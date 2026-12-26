# Tasks: Station 6.8 — Customer credit limits, tags and blocks

**Input** [Spec](spec.md), [plan](plan.md), [model](data-model.md), [HTTP](contracts/api.md) and [transactions](contracts/transactions.md).
**Tests** Mandatory, written before the behavior they verify. Checkboxes describe future work. Every AC reference includes all lettered variants in that family. The test suite covers the referenced Given/When/Then variants, exact scale-three amounts, physical quantities, HTTP status, code or sync result and zero unintended effects.

## Phase 1: Setup

- [ ] T001 Verify D1–D3 approved by Walid on 2026-12-26. Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034. Confirm shared ownership in `docs/pospay/PIPELINE.md` and coordinate `src/app/api/sales/route.ts` with the restaurant lead. Check 019 migration 0184 and `lineKind` plus 018/025–028 integration points against [plan.md](plan.md). Verify the applied `0188` boundary before any further migration work. Covers FR-004 and FR-019.
- [ ] T002 Prepare `src/lib/db/test-support/customer-credit.ts` with two tenants, two branches, scoped staff, different invoice totals, confirmed sources, original allocations, shifts and a device grant. Capture stock, holds, counters, drawer and GL for refusal assertions across SC-001–SC-004.

## Phase 2: Foundational prerequisites

- [ ] T003 Test migration and RLS in `src/lib/db/__tests__/customer-policy.pglite.test.ts` for AC-02, AC-10, AC-15 and AC-23. Assert old null/zero, no synthetic holds or tags, history immutability, field boundaries, storage deltas, erasure order, repeat-safe data defaults and rollback. Include retained events on archive, scoped source decisions and operation/notice uniqueness.
- [ ] T004 Implement `src/lib/db/schema.ts`, `drizzle/NNNN_customer_credit_tags_block.sql` and `drizzle/meta/` per data-model.md `Customer.creditLimit`, `Customer.blockStatus`, `Customer.displayReason`, `Customer.policyVersion`, `PolicyEvent.customerId`, `PolicyEvent.version`, `PolicyEvent.actorId`, `PolicyEvent.reason`, `PolicyEvent.before`, `PolicyEvent.after`, `PolicyEvent.occurredAt` and `PolicyEvent.requestKey`. Include tenant keys, policies, constraints and immutable history for FR-009–FR-015. Implement immutable replay per data-model.md `PolicyEvent.response`.
- [ ] T005 Complete the same schema and migration for FR-005–FR-008, FR-021 and FR-023–FR-024 per data-model.md `SalesOrder.creditHeld`, `WorkOrder.creditHeld`, `SalesOrder.creditCurrency`, `WorkOrder.creditCurrency`, `Tag.id`, `Tag.name`, `Tag.nameKey`, `CustomerTag.customerId` and `CustomerTag.tagId`. Include scoped indexes and offline alert uniqueness. Register storage and deletion order in `src/lib/storage/table-modules.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Retain `0188` online review objects inert. Use data-model.md `SalesOrder.creditRevision`, `WorkOrder.creditRevision`, `OrderOperation.requestKey`, `OrderOperation.binding`, `OrderOperation.result`, `Source.revision`, `Notice.policyVersion`, `Notice.highWater` and `Notice.receipt`. Cover FR-020 and FR-022. Apply source branch policies and retained references.
- [ ] T006 Define customer decision codes, fresh checks, safe response allowlists and validation in `src/lib/customers/policy.ts`, `src/lib/auth/require-fresh-permission.ts` and `src/lib/validation/schemas/customers.ts` per [HTTP](contracts/api.md) for FR-001, FR-009, FR-012–FR-015 and FR-023. Check protected raw JSON keys and mapped column presence before validateBody or Zod stripping. Preserve dedicated null clears and the HTTP buyer matrix.

**Checkpoint** Schema fixtures pass for both tenants. No downstream writer starts before the shared constraints and refusal contract are agreed.

## Phase 3: US1 — Company capacity (P1)

**Independent test** Mix verified tender and deferred amounts at the final minor unit. Run the confirmation race against a fixture writer first and the real route after US2.

- [ ] T007 [P] [US1] Test AC-01, AC-02 and AC-04 in `src/app/api/__tests__/customer-capacity.pglite.test.ts`. Reproduce the reserved-mode shortcut without an offline allocation. Include legacy unpaid, split, zero, unlimited, wallet, reversed payment, GCC precision and a client-total mismatch. Test every buyer matrix body and equality per writer, clearing L with positive O, authorized prior spend, fresh grant refusal, reconciliation and vehicle cash/bank proof, forged downPayment, shift, advances, suppression, replay and failed GL rollback. Measure batch query counts for 1 and 100 invoices.
- [ ] T008 [P] [US1] Test AC-03 in `src/lib/customers/__tests__/capacity.pg.test.ts` on disposable local PostgreSQL only. Force both lock orders, competing allocation and concurrent policy change. Prove committed exposure under the serialized winner, no deadlock or double issue. Include AC-07c and AC-09c. Race payment reversal, two fully paid work invoices, direct POS versus dedicated invoice, linked appointment conversion/edit/invoice/cancellation versus policy, archive versus confirmation and void versus reissue. Rerun after T014, T019, T023 and T027.
- [ ] T009 [US1] Extend `src/lib/customers/credit-limit.ts` under the existing buyer lock per [transactions.md](contracts/transactions.md). Preserve allocated debt, device caps, consumed-generation restrictions, zero and unlimited distinctions and invoice/reversal lock order. Test batch read count with 1 and 100 invoices in T007. Replace null-with-reservation refusal for ordinary credit. Enclose D/O/H in one bounded company read with explicit tenant/buyer joins and finally restoration. Verify src/__tests__/branch-writers-ratchet.test.ts without broadening access. Preserve first-read NO KEY UPDATE where sufficient and use UPDATE from the start on work invoices. Ensure exposure-changing writers in src/app/api/accounting/ use invoice-first serialization.
- [ ] T010 [US1] Integrate `src/app/api/vehicle-sales/route.ts` and both invoice guards. Hand the restaurant lead the `src/lib/customers/credit-limit.ts` adapter for `src/app/api/sales/route.ts`. Verify linked buyer, full-payment gate, return distinction, localized refusal, replay and split checkout jointly. Apply buyer matrix to each adapter. Implement D1 evidence, unique bank use, cash shift, payment rows, drawer, advances and GL atomically. Check POS linked work identity under lock before guest checks. Complete live substitution in T014.

**Checkpoint** Verify the arithmetic and unreserved invoice adapters. Repeat AC-02b after T027 and all live hold paths after US2.

## Phase 4: US2 — Confirmed commitments (P1)

**Independent test** Confirm, resize, bill and cancel known quantities with unrelated reservations present.

- [ ] T011 [P] [US2] Test AC-05 and AC-06 in `src/app/api/__tests__/order-credit.pglite.test.ts` for both order kinds, supported edits, old unassessed orders, reassignment, stale updates and duplicate cancellation. Assert no physical movement on confirmation. Use work services PUT and reassignment. Reject sales commercial edit and status-only close, assert both reservations and no prepaid offset.
- [ ] T012 [P] [US2] Test AC-07 and AC-08 in `src/app/api/__tests__/invoice-credit.pglite.test.ts`. Exercise residual allocation, real tenders, partial conversion where supported, reduction below commitments, unrelated holds, rollback and same-key retry. Assert locked work buyer through POS, void of partial/final/cancelled shares under block and limit cut, exact cost inverses, day-eight replay, changed key binding, stale revision and all four AC-08 failure codes. Verify 30.000 hold, stock, counter and retry after each failure.
- [ ] T013 [US2] Implement `src/lib/customers/order-holds.ts` and `src/app/api/sales-orders/[id]/route.ts`, `src/app/api/work-orders/[id]/route.ts` plus parts, services and creation/conversion writers. Reprice remaining lines, guard version and revalidate edits under the source and customer locks. Apply P3, reject status-only fulfillment and unsupported payment evidence. Increment credit revisions on every source mutation. Persist immutable operation receipts with request binding, revisions and line intervals.
- [ ] T014 [US2] Integrate substitution and retry evidence in `src/app/api/sales-orders/[id]/create-invoice/route.ts` and `src/app/api/work-orders/[id]/invoice/route.ts`. Re-run T008 with real confirmation and verify only the fulfilled stock share is released. Include direct POS work billing in src/app/api/sales/route.ts with the restaurant lead and eligible hold restoration on invoice void in src/app/api/sales/[id]/route.ts. Check durable replay before freshness, revalidate the locked buyer, consume or restore only proven shares and preserve mandatory inverses.

**Checkpoint** A hold converts without increasing exposure twice. Failure preserves the entire unbilled share.

## Phase 5: US3 — Policy and POS disclosure (P1)

**Independent test** Change policy in one branch and attempt checkout, booking and policy checks in another.

- [ ] T015 [P] [US3] Test AC-09, AC-10, AC-11 and AC-14 in `src/app/api/__tests__/customer-policy.pglite.test.ts`. Cover revoked overrides, blank/501-character reasons, invalid display code, stale version, altered retry, zero omission, profile/import bypass and payment reversal. Check raw null, zero, omission and empty fields on create, edit and imports, archive/dependency protections, audit failure, no-op and exact warning replay after collection and later change. Exercise actual allocated payment, reversal, advance and standalone journal fixtures.
- [ ] T016 [P] [US3] Test AC-12 and AC-15 in `src/app/api/__tests__/customer-block.pglite.test.ts` across cash, credit, orders, booking, promotion, split, reassignment, protected history, foreign keys and guessed source references. Assert blocks apply across activities and tenants stay isolated. Cover layaway creation and completion, zero-price promotion, full interruption, automatic online resume after fresh credit/eligibility checks without separate review, and paid online credit-only fulfillment per review matrix.
- [ ] T017 [P] [US3] Test AC-13 and AC-15 in `src/app/api/__tests__/customer-summary.pglite.test.ts` and `src/components/pos/__tests__/CustomerCredit.test.tsx`. Check all five fields, payment preview, unlimited label and full block. Inspect errors, cached payload, DOM, exports and stale quote replacement. Assert AC-13 wallet regression in POSPaymentModal and JSON, proposed cash, deposit, own hold, cumulative and additional fields. Verify hidden work/sales holds, device remainder and restoration on throw and success.
- [ ] T018 [US3] Implement `src/app/api/customers/[id]/credit-policy/` including history, and `credit-summary/`. Use `src/lib/customers/policy.ts` for versioned changes and warning. Close generic write paths in `src/app/api/customers/`, `src/lib/import-export/entity-config.ts` and `src/components/modals/CustomerFormModal.tsx`. Store and replay original warning, enforce raw input rejection for imports and profile flows, protect DELETE with company dependencies and archival. Preserve events and remove links atomically.
- [ ] T019 [US3] Integrate policy and scoped source checks under `src/app/api/{appointments,service-appointments,reservations,restaurant-orders,sales-orders,work-orders,vehicle-sales}/`, including waitlist, edits and conversion. Coordinate checkout guard with the restaurant lead. Preserve settlement access. Integrate src/app/api/layaways/route.ts, src/app/api/layaways/[id]/complete/route.ts and src/app/api/held-sales/ with every review matrix writer. Apply D2 Option 2: after an explicit lift, resume online work automatically after fresh credit/eligibility checks under lock, without an online review endpoint. Align appointment first locks, sorted discovery and revalidation across conversion, edits, invoices and cancellation in docs/pospay/LOCK_ORDER.md and src/lib/validation/tenant-references.ts.
- [ ] T020 [US3] Render translated policy controls and summary in `src/app/c/[slug]/customers/page.tsx`, `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/`. Refresh projections after committed changes. Update `messages/ar/` and `messages/en/` for decisions and errors. Label wallet, outstanding invoices, available credit, total and additional payment separately. Use D3 public codes only.

**Checkpoint** Check SC-002 with a restricted cashier and a separately authorized credit manager. Complete the D2 automatic-resume and offline Q7 review lifecycle checks after T028.

## Phase 6: US4 — Settlement and inventory (P1)

**Independent test** Use linked historical receipts under each block and compare the financial and physical journals.

- [ ] T021 [P] [US4] Test AC-16 in `src/app/api/__tests__/blocked-settlement.pglite.test.ts`. Include deposit duplicate, capped tender, unauthorized attempt, closed shift, overpayment, auto-post on/off, exact cash retained and explicit block persistence. Include AC-11 payment sequence and authorized layaway installments, cancellation, forfeiture and refunds.
- [ ] T022 [P] [US4] Test AC-17, AC-18, AC-19 and AC-26 in `src/app/api/__tests__/customer-stock.pglite.test.ts`. Assert unit conversion, service exclusion, distinct FEFO/FIFO, original allocation, quarantine, waste, mapped 5500, physical 5910 and separate money-only settlement. Verify no financial or quantity effect on refused or replayed trade. Verify cost-only fifo_fulfilment by sale, collection exclusion, direct work versus WIP and cancellation, partial expired/quarantined returns, linked waste entitlement, failed disposal rollback, original suppression and independent 5910 pairs.
- [ ] T023 [US4] Preserve settlement classification in `src/lib/customers/policy.ts` and integrate with `src/app/api/sales/[id]/payments/route.ts` and `src/lib/appointments/deposits/refunds.ts`. Coordinate return and stock fixtures with the restaurant lead in `src/app/api/sales/route.ts` using the existing inventory helpers. Keep the stock writer authoritative. Integrate src/app/api/sales/[id]/route.ts void and work cancellation with T014, original cost evidence, WIP inverses and 027 linked waste rollback. Reconcile D after allocation and reversal.

**Checkpoint** SC-003 reconciles restored and discarded shares without exposing cost to cashiers.

## Phase 7: US5 — Offline and unfinished orders (P1)

**Independent test** Queue one final action and one unfinished action across policy receipt. Retry each twice.

- [ ] T024 [P] [US5] Test AC-20 and AC-22 in `src/lib/pos/__tests__/customer-notice.pglite.test.ts`. Include before/after receipt, same generation, stale grant, missing proof, mismatched amount, remaining cap, failed posting, refresh recovery, replay and one alert. Cover entirely offline create/edit/final across batches, lost acknowledgment, crash recovery, receipt boundaries outside numbering, complete issue through release and duplicate close. Test active generation versus fresh PUT and admission versus settlement errors.
- [ ] T025 [P] [US5] Test AC-21 and AC-22 in `src/app/api/__tests__/customer-review.pglite.test.ts`. Check paid open orders, review deduplication, dependent actions, reauthorization, cancellation, reconciliation and a later unblock without automatic fulfillment for offline Q7. Run AC-14b for every online source, checking active full refusal, cancellation, automatic resume on fresh eligibility, insufficient capacity and a second full block. Test unresolved gaps, current eligibility, late shift and quarantine.
- [ ] T026 [US5] Extend `src/lib/pos/offline/{queue,snapshot,settlement}.ts` and `src/lib/validation/schemas/offline-pos.ts` per data-model.md `Notice.policyVersion`, `Notice.highWater`, `Notice.receipt`, `Completion.policyVersion` and `Completion.sequence`. Persist signed receipt boundaries outside action numbering before further spending. Mark cached summaries as stale.
- [ ] T027 [US5] Integrate `src/lib/pos/offline/{credit-server,replay}.ts` and `src/app/api/pos/offline/{sync,reviews,audit}/` with the restaurant lead's reserved-sale binding. Persist one alert or conflict and preserve stronger review controls. Wire src/app/api/pos/offline/devices/[deviceId]/credit/ PUT and reconcile POST. Implement admission boundaries, sealed chain staging, atomic parent/child materialization, receipt recovery, action-only finalSequence checks and single release.
- [ ] T028 [US5] Resolve mandatory offline Q7 reviews via `/pos/offline/reviews`; enforce fresh scoped authorization, current eligibility, applicable event, retry evidence and cancellation. Display scoped evidence in existing offline audit and order views. Do not add online `POST /customer-credit-reviews/[kind]/[id]`; D2 Option 2 resumes eligible online work automatically after fresh checks. Keep immutable `0188` online review objects inert.

**Checkpoint** SC-003 includes one accepted sale and one retained review after duplicate sync.

## Phase 8: US6 — Classification (P2)

**Independent test** Compare the same checkout with zero and two tags.

- [ ] T029 [P] [US6] Test AC-23 and AC-24 in `src/app/api/__tests__/customer-tags.pglite.test.ts`. Include NFC, case and whitespace duplicates, length 0/64/65, control characters, cross-tenant links, unauthorized removal, repeated filters and pagination. Include list-only known-ID denial, unauthorized add, foreign filter, equal names across pages and duplicate filter IDs.
- [ ] T030 [P] [US6] Test AC-25 in `src/app/api/__tests__/tagged-sale.pglite.test.ts` against the same buyer's untagged price, type, tier, points, limit, block and authorization. Compare existing 1.000 loyalty discount, 10.000 undiscounted basket and full block.
- [ ] T031 [US6] Implement `src/lib/customers/tags.ts`, `src/app/api/customer-tags/route.ts`, `src/app/api/customers/[id]/tags/[tagId]/route.ts` and `src/app/api/customers/route.ts` with scoped all-tag filtering. Apply P1 before lookup, deduplicate IDs and order by name then ID before pagination.
- [ ] T032 [US6] Add translated management, linking and filtering controls in `src/app/c/[slug]/customers/page.tsx` and `messages/{ar,en}/`. Preserve all existing type and loyalty fields.

**Checkpoint** SC-004 classification and pricing comparisons pass.

## Phase 9: Cross-cutting checks

- [ ] T033 Test SC-002 and SC-004 in `e2e/tests/ui-workflows/customer-credit.spec.ts`. Exercise AC-09, AC-12, AC-13, AC-14, AC-20, AC-21 and AC-24 across all changed screens in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Check 44 px touch targets below 1024, Latin digits, Gregorian tenant time, table containment and no page overflow.
- [ ] T034 Reconcile SC-001–SC-004 with [analysis.md](analysis.md), [plan.md](plan.md) and the merged dependency interfaces. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Report failures and isolated reruns. Follow the heavy review, debate and bot workflow. Document migration scope and test evidence for lead and PM.

## AC to test map

| Story | Acceptance criterion → mandatory test task |
|---|---|
| US1 | AC-01 → T007, AC-02 → T003/T007, AC-03 → T008, AC-04 → T007 |
| US2 | AC-05 → T011, AC-06 → T011, AC-07 → T008/T012/T022, AC-08 → T012 |
| US3 | AC-09 → T008/T015, AC-10 → T003/T015, AC-11 → T015/T021, AC-12 → T016/T021, AC-13 → T017, AC-14 → T015/T025, AC-15 → T003/T016/T017 |
| US4 | AC-16 → T021, AC-17 → T022, AC-18 → T022, AC-19 → T022, AC-26 → T022 |
| US5 | AC-20 → T024, AC-21 → T025, AC-22 → T024/T025 |
| US6 | AC-23 → T003/T029, AC-24 → T029, AC-25 → T030 |

## Dependencies & Execution Order

T001–T006 gate all stories. Author and run the relevant failing fixtures from T007–T030 before their first production change, including T006 validation, T014 inverses and T019 online policy checks. Where full integration depends on later tasks, use the first checkpoint for component assertions and repeat the full acceptance family after the last participating task. US1 precedes US2. US3 uses their shared calculation. US4 and US5 integrate after US3. US6 can start after the foundation, with T030 rerun against completed credit enforcement. Serialize edits to the same file and merge the migration as one unit. T033–T034 follow all stories.

## Parallel Example

After fixture setup T007 and T008 use separate databases and test files. T015–T017 can run together. T021–T022 and T024–T025 use separate fixtures. Parallel markers apply to independent file work only.

## Implementation Strategy

Use US1 as the first arithmetic checkpoint. Integrate one story at a time and rerun earlier tests after each shared change. Ship the station together after the final gates. The PM assigns NNNN. Implementers do not commit.
