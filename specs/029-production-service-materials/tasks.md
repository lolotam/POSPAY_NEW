# Tasks: Production orders and service materials

**Input**: [Plan](plan.md), [spec](spec.md), [data model](data-model.md), [production](contracts/production.md) and [services](contracts/services.md). Future delivery checklist. No implementation is part of this draft.

**Tests**: Every AC named in a test task is a separate required test case, including each alternative and failure branch. Assert status, stable error on refusal, exact KWD amounts, physical and available balances, immutable links, parent outcome and absence of collateral effects. Use two tenants on PGlite for every persistence change. Use disposable local Postgres only for real races PGlite cannot exercise. Write failing tests first within each phase. Define cross-cutting UI tests before the first screen change and rerun in the final phase.

**Format**: T numbers are execution references. [P] marks independent test files. Story tags identify the owner of each change. Cross-cutting tasks cover all relevant stories.

## Phase 1 — Setup

Confirm the integration baseline before writing implementation files.

- [ ] T001 Compare [plan.md](plan.md) Phase 0 against merged 018, 025–028 and 019, `docs/pospay/PIPELINE.md` and `docs/pospay/LOCK_ORDER.md`. Require dated decisions for the [follow-up cards](spec.md#decision-boundary) before finalising this plan, rerun analysis and confirm `NNNN` assignment, owner of shared files and heavy plan critique. Covers all stories.
- [ ] T002 Agree the parent call and receipt boundaries in [contracts/production.md](contracts/production.md) and [contracts/services.md](contracts/services.md) with the restaurant and booking leads. Verify 0184 `lineKind` and 028 extension in `src/lib/db/schema.ts`. Read local Next.js guides before implementation. Covers FR-001, FR-016 and FR-018.

## Phase 2 — Foundational work

Block story integration until schema, authority and shared posting boundaries pass. T003 and T004 check the foundation first and expand to each parent as it lands.

- [ ] T003 [P] Test AC-057, AC-058 across each new and changed read, write, linked ID, scope, replay, export and RLS path in `src/app/api/__tests__/materials-scope.pglite.test.ts`. Include two tenants, role revocation and a forged branch. Test AC-088, AC-089 with each single-branch grant and both grants, reassignment, revoked replay, direct composite FK rejection under controlled RLS isolation, forced RLS and scoped fixture erasure. Test AC-084 in `src/app/api/__tests__/materials-lock-order.pg.test.ts` with barriers in both orders, including waitlist promotion versus booking change and deposit payout versus funded return. Expand with each parent integration.
- [ ] T004 [P] Test AC-001, AC-032, AC-057 in `src/lib/inventory/__tests__/materials-upgrade.pglite.test.ts` on empty and populated schemas, legacy bookings, retained recipe behaviour, rollback and safe rerun. Prove open-demand preflight and fail on unprovable revision.
- [ ] T005 Implement common tenant keys, references, forced RLS, immutable history, uniqueness and scoped indexed lookups in `src/lib/db/schema.ts` and `drizzle/NNNN_production_service_materials.sql`. Register in `drizzle/meta/_journal.json`. Implement the constraints in [data-model.md](data-model.md) for `Evidence.tenant_id`, `Evidence.source`, `Evidence.actor`, `Evidence.command`, `Item.method`, `Demand.method`, `Order.warehouse`, `Order.output`, `Order.origin`, `Order.state`, `Order.version`, `Order.expected`, `Order.good`, `Order.receipt`, `Order.reversal`, `Input.role`, `Input.material`, `Input.measure`, `Input.reason`. Implement [data-model.md](data-model.md) constraints for `Evidence.site`, `Evidence.branch`, `Command.key`, `Command.operationScope`, `Command.fingerprint`, `Command.result`, `Demand.recipe`. Extend the existing privileged tenant-erasure path and retain immutable stamps at both ends.
- [ ] T006 Complete the same `src/lib/db/schema.ts` and `drizzle/NNNN_production_service_materials.sql` change for allocation links, typed defaults and lifecycle constraints. Preserve existing receipts and create no duplicate lineKind. Implement the constraints in [data-model.md](data-model.md) for `Share.quantity`, `Share.physical`, `Share.financial`, `Share.posting`, `Default.service`, `Default.material`, `Default.measure`, `Default.version`, `Visit.owner`, `Visit.service`, `Visit.warehouse`, `Visit.snapshot`, `Visit.state`, `Hold.owner`, `Hold.quantity`, `Hold.state`, `Use.actual`, `Use.reason`, `Use.issue`, `Use.performer`, `Disposition.owner`, `Disposition.returned`, `Disposition.lost`, `Disposition.evidence`. Implement [data-model.md](data-model.md) constraints for `Visit.id`, `Visit.origin`, `SaleItem.occurrenceId`, `SaleItem.originalLine`, `Source.retiredAt`, `WasteLog.kind`, `WasteLog.source`. Add typed FKs, one original billing, live-only ownership indexes, tombstones and deferred coverage checks. Include every new dependent in scoped erasure.
- [ ] T007 Extend `src/lib/inventory/stock-locks.ts`, `src/lib/inventory/stock-posting.ts` and `docs/pospay/LOCK_ORDER.md` for source discovery, ownership and compensation in the 028 sequence. Preserve 025 physical identities and 026/028 evidence for FR-005, FR-008, FR-009, FR-011, FR-016 and FR-019. Apply plan Phase 1 in `src/lib/appointments/booking/transaction.ts`, waitlist, deposit, tenant references, appointments, conversion, cancellation, invoice and sale return writers. Separate advisory keys from rows, prelock users before appointments and deposits, remove late appointment locks after GL. Coordinate shared writers before activation.
- [ ] T008 Apply shared scoped validation, field projections, transaction receipts and replay checks in `src/lib/inventory/material-commands.ts` using `src/lib/idempotency/server.ts`. Cover FR-021 and FR-022, including drift and rollback. Require UUID keys on every uncovered workshop and parent write and retain them in client retries. Use unique (tenantId, operationScope, key) only, result actor/membership checks, full resource/version/body fingerprint and durable replay after HTTP expiry. Apply the ordered field error matrix on preview and commit.

## Phase 3 — US1 — One sale source (P1, MVP)

**Goal and independent test**: Sell each mode under seeded stock. Verify one physical and financial owner per share.

- [ ] T009 [P] [US1] Test AC-001, AC-002, AC-003, AC-004, AC-006 in `src/app/api/__tests__/production-mode.pglite.test.ts` including no raw fallback and mode-changing races under locked state. Test AC-070 across all recipe, component and tracking writers.
- [ ] T010 [P] [US1] Test AC-005, AC-007, AC-064 in `src/lib/inventory/__tests__/production-fulfilment.pglite.test.ts` including void, split, offline replay, unmade and already issued withdrawal.
- [ ] T011 [US1] Implement FR-001 and FR-002 method selection, active-claim guards and frozen demand in `src/lib/inventory/production-mode.ts` and `src/app/api/items/[id]/production-mode/route.ts`. Guard `src/app/api/recipes/route.ts`, `src/app/api/recipes/[id]/route.ts`, item update and bulk paths with the same locks. Freeze recipe components and reject missing split proof.
- [ ] T012 [US1] Integrate FR-001 and FR-002 into `src/lib/sales/sale-finalisation.ts`, `src/lib/pos/split-issuance.ts`, `src/lib/pos/split-terminal.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and kitchen withdrawal. Hand off `src/app/api/sales/route.ts` integration to its restaurant lead and verify deferred/offline paths together. Extend 027 kitchen withdrawal and waste-log reversal guards for both ready-stock sources under FR-006.
- [ ] T013 [US1] Add FR-001 method selection and warnings to `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx` and the item editor for manual products. Keep role and site restrictions.

## Phase 4 — US2 — Atomic production (P1)

**Goal and independent test**: Approve a recipe and a manual order independently. Compare quantity, valuation and approved transfer receipts.

- [ ] T014 [P] [US2] Test AC-008, AC-009, AC-010, AC-011, AC-012, AC-014, AC-015, AC-018, AC-019, AC-065 in `src/app/api/__tests__/production-orders.pglite.test.ts`. Exercise every draft transition and transfer ownership. Test AC-071, AC-077 and the shared field matrix independently, including forbidden target, protected fields, tracking, precision and balance overflow.
- [ ] T015 [P] [US2] Test AC-013, AC-016, AC-017, AC-020, AC-021, AC-022, AC-023 in `src/lib/inventory/__tests__/production-cost.pglite.test.ts`. Include mixed layers, serials, quarantine, unknown warnings, 100 repeated rows, two-decimal GCC rounding, sell-through and posting disabled. Test AC-072, AC-073, AC-074, AC-076. Assert exact 5100, 1140 and 5910 legs, disjoint matches and atomic rollback. Repeat service loss fixtures after US6.
- [ ] T016 [P] [US2] Test AC-059, AC-061 in `src/app/api/__tests__/production-atomicity.pglite.test.ts` including changed fingerprints, pending writes, permission loss and rollback after the last leg. Test AC-085 for every workshop mutation and production approval, including key reuse after cache cleanup and actor or membership changes. Repeat on integration.
- [ ] T017 [P] [US2] Test AC-060 in `src/lib/inventory/__tests__/production-race.pg.test.ts` using competing connections. Also race a last-input sale against approval.
- [ ] T018 [US2] Implement FR-003–FR-005 and FR-007 locked recipe/manual validation, quantity expansion, output and draft versions in `src/lib/inventory/production.ts`. Reuse 018 conversion and 025 validation. Support terminal draft cancellation, stale version refusal and claim removal.
- [ ] T019 [US2] Implement FR-006, FR-008 and FR-009 through `src/lib/inventory/production.ts`, `src/lib/inventory/fifo-posting.ts` and `src/lib/accounting/auto-post.ts`. Link 027 disposal, independent FEFO, FIFO cost and per-movement 5910. Verify transfer handoff. Integrate 028 §3.8 matches, ordinary and suppressed price deltas, separate residual vouchers and both settlement errors. Extend 027 waste-log validation, reporting inputs and source-control checks for production_spoilage.
- [ ] T020 [US2] Implement FR-003–FR-009 and FR-022 in `src/app/api/production-orders/route.ts`, `[id]/route.ts` and `[id]/approve/route.ts` under that directory. Include list and detail projections. Add `[id]/cancel/route.ts` with version and reason.
- [ ] T021 [US2] Build stock navigation, draft, review, approval and history for FR-003–FR-009 at `src/app/c/[slug]/stock/production-orders/page.tsx`. Include draft cancellation with reason and stale edit handling.

## Phase 5 — US4 — Confirm and release (P1)

**Goal and independent test**: Use independent scheduled visits to measure availability before and after confirmation, competing demand and cancellation.

- [ ] T022 [P] [US4] Test AC-030, AC-031, AC-032, AC-033, AC-035, AC-036, AC-067 in `src/app/api/__tests__/service-reservations.pglite.test.ts`. Include blocked lots, mixed dynamic and materialised commitments, deposit rollback, unchanged defaults, stale defaults, no-shows and deletion. Test AC-078, AC-079 including ties, no fallback, fraction removal, invalid replacements and completion.
- [ ] T023 [P] [US4] Test AC-037 in `src/app/api/__tests__/workshop-material-handoff.pglite.test.ts` including conversion without duplicate holds and a restored confirmation. Test AC-080, AC-081 across embedded create, all three verbs on both child routes, handback, series deletion, tombstones and failed refit rollback.
- [ ] T024 [P] [US4] Test AC-034 in `src/lib/inventory/__tests__/service-reservation-race.pg.test.ts`. Race confirmation against confirmation, another issue and a move with competing claims.
- [ ] T025 [US4] Implement FR-012 revisioned set replacement, reads and snapshots at `src/app/api/service-materials/[kind]/[id]/route.ts` and `src/lib/inventory/service-materials.ts`. Keep typed service owners separate.
- [ ] T026 [US4] Implement FR-012–FR-014 in `src/lib/inventory/service-reservations.ts`, `src/lib/uom/holds.ts`, `src/lib/uom/availability.ts` and `src/lib/sales/stock-reservations.ts`. Fit 026 claims and exclude only the verified replacing share. Select the first active branch site by createdAt then ID. Check exact independent occurrence quantities before pooling, retain unchanged snapshots and refit both service and part demand.
- [ ] T027 [US4] Wire FR-013 and FR-014 through `src/lib/appointments/booking/change.ts`, `src/app/api/appointments/[id]/route.ts` and `src/app/api/work-orders/[id]/route.ts` for every entry, move, conversion and exit, preserving 015/016 gates and parent rollback. Include `src/app/api/work-orders/route.ts` POST, POST/PUT/DELETE on `src/app/api/work-orders/[id]/services/route.ts` and `src/app/api/work-orders/[id]/parts/route.ts`, job DELETE and recurring appointment DELETE. Preserve history, hand back or release before detach and reject consumed changes. Wire occurrence identity into booking creation and conversion.
- [ ] T028 [US4] Show FR-012–FR-014 default editing, hold state, shortage and retry in `src/app/c/[slug]/service-appointments/page.tsx` and `src/app/c/[slug]/work-orders/[id]/page.tsx`, respecting catalogue and branch permissions.

## Phase 6 — US5 — Complete once (P1)

**Goal and independent test**: Use seeded holds and direct jobs. Verify exact issue, retained price and no duplicate invoice cost.

- [ ] T029 [P] [US5] Test AC-038, AC-039, AC-040, AC-041, AC-042, AC-043, AC-068 in `src/app/api/__tests__/service-completion.pglite.test.ts` with lower, higher, zero and unchanged actuals, expiry and early checkout.
- [ ] T030 [P] [US5] Test AC-044, AC-045, AC-046 in `src/app/api/__tests__/service-invoice.pglite.test.ts` including invoice-first completion, distinct billed shares, suppressed posting and offline replay. Test AC-082, AC-083 across both invoice routes, four starting states, grants, identical lines without deposit, null-item labour, missing and swapped links. Repeat single-line return after US6.
- [ ] T031 [US5] Implement FR-015–FR-017 performer and reason checks, actual conversion, hold release and unique completion in `src/lib/inventory/service-materials.ts` and `src/lib/validation/schemas/service-appointments.ts`. Apply the invoice matrix, immutable completion check on services and parts, and scoped actuals per occurrence.
- [ ] T032 [US5] Connect `src/lib/appointments/booking/change.ts`, `src/app/api/work-orders/[id]/route.ts`, its `invoice/route.ts`, `src/lib/sales/sale-finalisation.ts` and `src/lib/accounting/auto-post.ts` for FR-016 and FR-017. Pass the sale hook to the restaurant lead. Separate 5100 from 028 parts/WIP ownership. Extend `src/lib/appointments/booking/read.ts`, POS drafts, held and offline cart payloads, strict sale schemas and `sale_items` persistence for position and occurrence even without deposit. Integrate both invoice routes, null-item labour and appointment finalisation. Require explicit line mappings.
- [ ] T033 [US5] Implement FR-015 actual entry and reason controls in `src/app/c/[slug]/service-appointments/page.tsx`, `src/app/c/[slug]/work-orders/[id]/page.tsx` and direct service checkout with the sales lead.

## Phase 7 — US3 — Reverse a run (P2)

**Goal and independent test**: Use seeded output evidence. Show complete recovery and rejection after an intervening claim.

- [ ] T034 [P] [US3] Test AC-024, AC-025, AC-026, AC-027, AC-066 in `src/app/api/__tests__/production-reversal.pglite.test.ts` including historical price, lot, serial and rounding compensation.
- [ ] T035 [P] [US3] Test AC-028, AC-029 in `src/lib/inventory/__tests__/production-survival.pglite.test.ts` including replacing missing units and ambiguous sources. Race reversal against shipment in `src/lib/inventory/__tests__/production-reversal.pg.test.ts`. Test AC-075 for both partial and full matches.
- [ ] T036 [US3] Implement FR-010 and FR-011 original entitlement proof and all-or-nothing recovery in `src/lib/inventory/production-reversal.ts` and `src/app/api/production-orders/[id]/reverse/route.ts`. Reject any settlement use of the original output.
- [ ] T037 [US3] Add the FR-010 and FR-011 recovery review, reason, refusal and history links to `src/app/c/[slug]/stock/production-orders/page.tsx`.

## Phase 8 — US6 — Recover or reclassify (P2)

**Goal and independent test**: Use a seeded posted service. Reconcile original expense, remaining physical stock, refunds and waste.

- [ ] T038 [P] [US6] Test AC-047, AC-048, AC-049, AC-050, AC-051, AC-052, AC-053, AC-069, AC-090 in `src/app/api/__tests__/service-disposition.pglite.test.ts`. Check interrupted use, missing decisions, mixed lots, partial refunds, conflicts and unrelated returns. Test AC-086, AC-087 for both preview and commit, including reversed lot choice, one-fils residual, cumulative exhaustion, true void and conflicting batch errors. Verify quantity-derived partial tender and commission limits.
- [ ] T039 [P] [US6] Test AC-054, AC-055, AC-056, AC-062 in `src/lib/inventory/__tests__/service-reconciliation.pglite.test.ts`, including saved suppression, return rounding, closed period refusal, export, deposit caps and journal rollback. Repeat AC-076 across all four typed sources including independent reversal refusal, expense and export counts.
- [ ] T040 [P] [US6] Test AC-048 in `src/lib/inventory/__tests__/service-disposition-race.pg.test.ts` by racing cancellation and refund on one occurrence.
- [ ] T041 [US6] Implement FR-018–FR-020 in `src/lib/inventory/service-disposition.ts` and `src/lib/accounting/auto-post.ts` with source-capped compensation, non-physical 027 classification and independent rounding. Implement movement-level M/R cumulative allocation under 028 §3.6, restock versus true void priority, typed service_loss and source control.
- [ ] T042 [US6] Connect FR-018–FR-020 in `src/app/api/work-orders/[id]/route.ts`, `src/app/api/sales/[id]/route.ts` and salon completion and pre-use cancellation in `src/lib/appointments/booking/change.ts`. Coordinate original sale return input and decision UI with the restaurant lead for `src/app/api/sales/route.ts`. Extend `src/app/api/sales/[id]/return-preview/route.ts`, original sale line lookup, refund and void linkage. Retest consumed edit refusal on both child routes.
- [ ] T043 [US6] Implement FR-023 scoped reconciliation and exports in `src/lib/accounting/reports.ts`, `src/lib/reports/inventory.ts`, `src/lib/reports/export.ts` and the waste, job-card and parts reports named in `plan.md`. Split linked waste before grouping. Join all four typed 027 sources once. Filter both historical endpoints before totals and exports.

## Phase 9 — Polish and cross-cutting checks

All stories must pass before handoff.

- [ ] T044 Test AC-058, AC-063 in `src/components/__tests__/materials-views.test.tsx` and browser checks for every changed screen. Require all eight layouts, denial and redaction, keyboard access, errors and retry.
- [ ] T045 Complete FR-021 and FR-023 across `src/app/c/[slug]/` and `messages/{ar,en}/`. Apply ui-sdk to touched components, localise all copy and codes, support tenant clock, Latin digits, full-column phone tables and 44 px targets below 1024 px.
- [ ] T046 Run [plan.md](plan.md) verification and all SC-001 through SC-006. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Record isolated reruns if load-sensitive. No skipped or weakened tests.
- [ ] T047 Attach all-story evidence, data-change scope, handoff status and findings disposition to the delivery record under `docs/pospay/PIPELINE.md` rules. Require independent heavy review, debate, fixes and gates, bot and PM coordination. No manual migration or deployment.

## Dependencies & Execution Order

- T001–T002 precede T003–T008. Schema work T005 and T006 is sequential. All stories depend on the foundation. Use the existing database harness only.
- MVP demonstration is US1 with seeded ready stock. US2 uses US1 mode checks. US3 follows US2. US4 can proceed independently of production. US5 uses US4 holds. US6 uses US5 issue evidence. Test each story independently with the fixtures in [spec.md](spec.md).
- Parallel examples within each story are T009 with T010, T014 with T015–T017, T022 with T023–T024, T029 with T030, T034 with T035 and T038 with T039–T040. Serialize edits to schema, stock, auto-posting, translations and shared parent files. Run each story's tests again after integration.
- Start T044 before any screen edits. T044–T047 close the station after all stories. The restaurant lead integrates the shared sales route and 019 discriminator once. PM owns migration ordering. Demonstration order grants no authority to deploy incomplete flows.

## Implementation Strategy

Work in small increments from the tests to domain behaviour, parent integrations and UI. Preserve test identities in the case names. Run the relevant pre-existing inventory, booking, deposit, kitchen, sales, WIP and return suites at each boundary. Retain the scoped receipts, account mappings and ledger assertions when refactoring. Final verification covers the entire station.
