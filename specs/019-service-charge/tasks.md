# Tasks: Restaurant service charge (station 5.2)

**Input**: `specs/019-service-charge/spec.md` and `specs/019-service-charge/plan.md`

**Tier**: Heavy

**Migration**: `0185_restaurant_service_charge.sql` (provisional on this branch; recheck at T074).

**Tests**: Required. Write the relevant failing tests before implementation. Persistence tests use two-tenant PGlite fixtures.

`[P]` identifies work that can proceed independently after its prerequisites. It does not authorize concurrent edits to shared files.

All new filenames below are proposed.

Completed documentation decisions are distinguished from unexecuted implementation and verification tasks.

## Phase 1 — Setup and decision closure

- [x] T001 Record the owner decisions Q1–Q6 and D1–D4 dated 2026-12-19 in `specs/019-service-charge/spec.md` and reconcile their contracts in `plan.md`, `tasks.md` and `analyze.md`.
- [x] T002 Record the original PM assignment of migration `0184` (superseded by provisional `0185`) and station 019 ownership of generic `lineKind` on sale and GL lines with `'goods' | 'service_charge'`. Record future extension by inventory station 028.
- [ ] T003 [P] Inventory settlement, return, reporting, sale-item consumers and offline entry points. Confirm the implementation guides in `node_modules/next/dist/docs/` and `.agents/skills/ui-sdk/SKILL.md` before coding.
- [ ] T004 [P] Establish the AC fixtures and expected-value matrix in `src/lib/db/test-support/service-charge-fixture.ts`, extending restaurant, split and offline fixtures with historical posting variants, register dependencies, independent server changes and accounting access.

**Checkpoint**: Owner and PM decisions are recorded. The implementation inventory and reproducible fixtures remain to be completed.

## Phase 2 — Foundational schema and calculation

- [ ] T005 [P] Add migration and compatibility tests in `src/lib/db/__tests__/restaurant-service-charge-migration.pglite.test.ts`. Verify historical null evidence, disabled defaults, valid field combinations, money precision, generic line classification, unique service lines, split guards, immutable accepted fields, accounting markers and `service.remove` operation acceptance.
- [ ] T006 [P] Add two-tenant persistence and reference tests in `src/lib/db/__tests__/restaurant-service-charge-isolation.pglite.test.ts`. Cover policy, order, part, invoice, return, GL, removal identities, offline actions, original service links and accounting exception reports.
- [ ] T007 [P] Write pure rate, calculation, eligibility, discount, tax and rounding tests in `src/lib/pos/__tests__/restaurant-service-charge.test.ts`.
- [ ] T008 [P] Write strict input and refusal contract tests in `src/lib/validation/schemas/__tests__/service-charge.test.ts`. Cover online and offline command shapes, reason boundaries, amount evidence, prohibited overrides, stable refusal codes and separation of accounting markers from refusals.
- [ ] T009 Implement the canonical tenant, order, part, merchandise contribution, sale, return, generic `lineKind`, GL and exception fields from `plan.md` §§1.2–1.9 in `src/lib/db/schema.ts`. Extend the offline operation check.
- [ ] T010 Create `drizzle/0185_restaurant_service_charge.sql` and matching `drizzle/meta/0185_snapshot.json` and `_journal.json` changes. Implement constraints, immutable evidence protection, service-line uniqueness, preserved merchandise and split ancestry, accounting marker validation and the extended `pos_offline_actions_rule_1`.
- [ ] T011 Update `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/test-support/replay-pglite.ts` and affected fixture helpers for the additive schema and extended operation list.
- [ ] T012 Implement exact shared service arithmetic, policy validation, effective removal calculation and invoice-based cumulative entitlement in `src/lib/pos/restaurant-service-charge.ts` using `src/lib/money/`.
- [ ] T013 Implement strict schemas and stable refusal serialization in `src/lib/validation/schemas/service-charge.ts`, `restaurant.ts`, `sales.ts`, `offline-pos.ts` and `src/lib/pos/refusal.ts`.

**Checkpoint**: Money primitives, schema and refusal contracts are independently testable. Existing historical records retain their financial behavior.

## Phase 3 — US1 Configure the restaurant charge

**Goal**: One authoritative, disabled-by-default restaurant policy.

**Independent test**: Enable 10% in two branches, change the percentage, disable it and verify authorization and audit evidence.

- [ ] T014 [P] [US1] Write configuration API tests in `src/app/api/__tests__/restaurant-service-charge-settings.pglite.test.ts`, including two branches, non-restaurant companies, exact rate boundaries, stale revisions and transactional audit failure.
- [ ] T015 [P] [US1] Write settings component tests in `src/app/c/[slug]/settings/__tests__/service-charge.test.tsx` covering effective `manageSettings`, disabled defaults and invalid input.
- [ ] T016 [US1] Implement scoped policy reads and versioned updates in `src/app/api/tenant/service-charge/route.ts`. Use `src/lib/auth/require-fresh-permission.ts` and `src/lib/utils/activity-log.ts`.
- [ ] T017 [US1] Add restaurant policy controls in `src/app/c/[slug]/settings/page.tsx` and translations in `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T018 [US1] Expose the operational policy snapshot to authorized order-taking clients through `src/app/api/restaurant-orders/route.ts` and the relevant POS initialization projection without widening administrative access.

**Checkpoint**: AC-001–AC-007 have independent coverage.

## Phase 4 — US2 Calculate, display and settle the bill

**Goal**: Identical accepted service across POS and Orders, with durable invoice-line evidence.

**Independent test**: Price, edit, resume and settle equivalent KWD 11.000 bills through both writers.

- [ ] T019 [P] [US2] Write order creation, editing, snapshot, version advancement and resume tests in `src/app/api/__tests__/restaurant-service-charge-orders.pglite.test.ts`.
- [ ] T020 [P] [US2] Write POS and Orders settlement tests in `src/app/api/__tests__/restaurant-service-charge-settlement.pglite.test.ts`, covering authorization, shifts, loyalty, mixed tenders, credit, retries, mismatches, correct service-line persistence and absence of stock effects.
- [ ] T021 [P] [US2] Write protected-attempt, order association and changed-terms tests in `src/app/api/__tests__/restaurant-service-charge-payment-attempts.pglite.test.ts`.
- [ ] T022 [P] [US2] Write POS, running bill and Orders presentation tests in `src/components/pos/__tests__/service-charge-totals.test.tsx`.
- [ ] T023 [US2] Extend `priceBill`, `acceptedSettlement` and `verifyCheckout` in `src/lib/pos/restaurant-bill.ts`. Capture the policy and accepted eligible line contributions.
- [ ] T024 [US2] Integrate first-save snapshots, edits, version advancement and projections in `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, item routes, resume/send routes, `src/lib/pos/restaurant-kitchen.ts` and `open-table-bills.ts`.
- [ ] T025 [US2] Extend `src/lib/pos/cart-money.ts`, `src/lib/sales/invoice-total.ts` and `loyalty-redemption.ts` for effective service and the pre-tip redemption basis.
- [ ] T026 [US2] Persist accepted invoice headers, `goods` lines and one positive `service_charge` line through a shared builder in both `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Exclude service from inventory, product quantities, serials, commissions and merchandise-only calculations. Preserve existing payment and drawer semantics.
- [ ] T027 [US2] Bind protected attempts and recovery to the accepted order and service terms in `src/lib/pos/checkout-intent.ts`, `payment-attempts.ts`, `terminal-attempt-core.ts` and `src/app/api/pos/payment-attempts/route.ts`. Establish reliable server-side bill association and compatible payment locking.
- [ ] T028 [US2] Implement shared service display in `src/components/restaurant/ServiceChargeRow.tsx`, `src/components/pos/CartPanel.tsx`, `RunningBillsModal.tsx`, `POSPaymentModal.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `OrderSettleDialog.tsx` and the POS and Orders pages.

**Checkpoint**: AC-008–AC-021 and AC-029 reconcile across both checkout paths.

## Phase 5 — US7 Authorized individual bill removal

**Goal**: Full removal with effective permission, mandatory reason and exactly one committed successful activity.

**Independent test**: Exercise all default roles, overrides, inaccessible branches, duplicate requests, payment protection, lifetime persistence and transactional failure.

- [ ] T029 [P] [US7] Add default-role, custom-role, override, module access and fresh-permission tests in `src/lib/auth/__tests__/service-charge-permission.pglite.test.ts`. Verify the effective permission API, reset behavior and grant eligibility.
- [ ] T030 [P] [US7] Add removal route tests in `src/app/api/__tests__/restaurant-service-charge-removal.pglite.test.ts` for valid reasons, invalid reasons, manual overrides, zero charges, version conflicts, actor identity, retries, later additions and prohibited restoration.
- [ ] T031 [P] [US7] Add lifecycle refusal tests in `src/app/api/__tests__/restaurant-service-charge-removal-guards.pglite.test.ts` covering unpaid split, undo, issued split, partial collection, invoice on account, completed payment, cancellation, closed bill, closed shift and protected attempt.
- [ ] T032 [P] [US7] Add activity integrity and rollback tests in `src/app/api/__tests__/restaurant-service-charge-audit.pglite.test.ts`, including unavailable activity persistence, scoped viewers, duplicate prevention, authorization after revocation and offline-origin attribution.
- [ ] T033 [P] [US7] Add fail-closed hook and dialog tests in `src/hooks/__tests__/service-charge-permission.test.tsx` and `src/components/restaurant/__tests__/RemoveServiceChargeDialog.test.tsx`.
- [ ] T034 [US7] Register `removeServiceCharge` in `src/lib/auth/roles.ts` and `src/lib/auth/require-fresh-permission.ts`. Integrate category, labels, effective API, override validation and role reset handling.
- [ ] T035 [US7] Update `src/app/c/[slug]/settings/role-permissions/page.tsx` and both `messages/*/settings.json` files for the new permission.
- [ ] T036 [US7] Implement `src/app/api/restaurant-orders/[id]/service-charge/remove/route.ts` and the shared locked removal transition in `src/lib/pos/restaurant-service-removal.ts`. Support authenticated online commands and verified offline replay.
- [ ] T037 [US7] Integrate current authorization on idempotent replay, payment-state classification, D2 refusal precedence, order locking, version advancement, D3 persistence and failure propagation in `src/lib/pos/restaurant-bill.ts`, `src/lib/idempotency/server.ts` where required, and the removal transition.
- [ ] T038 [US7] Write the transactional successful removal event using `src/lib/utils/activity-log.ts`. Update `src/app/api/activity-logs/route.ts` and `src/app/c/[slug]/activity-log/page.tsx` for scoped, translated display of original actor, amount, reason and offline provenance.
- [ ] T039 [US7] Implement `src/components/restaurant/RemoveServiceChargeDialog.tsx` and integrate it into the POS and Orders interfaces using `src/hooks/usePermission.ts` and `src/hooks/useEffectivePermissions.ts`. Provide the shared interface for the offline flow in Phase 9.

**Checkpoint**: AC-053–AC-067 are covered. Subsequent stories consume the accepted removal state.

## Phase 6 — US3 Split charged and removed bills

**Goal**: Preserve accepted effective service through station 5.1 allocation and issuance.

**Independent test**: Verify item splits, equal thirds, unpaid redistribution and removed-bill splits.

- [ ] T040 [P] [US3] Add exact allocation and remainder tests in `src/lib/pos/__tests__/restaurant-service-charge-split.test.ts`, including at least 30 allocation cases and tiny minor-unit amounts.
- [ ] T041 [P] [US3] Add split integration tests in `src/app/api/__tests__/restaurant-service-charge-split.pglite.test.ts` for issuance, additional tips, stale allocation, manager restrictions, removal, undo, residual redistribution and invoice-specific stored service lines.
- [ ] T042 [US3] Extend `allocateBill`, `distribute` callers and `residualSources` in `src/lib/pos/restaurant-bill-split.ts` for accepted service allocation.
- [ ] T043 [US3] Extend `src/lib/pos/restaurant-bill-split-apply.ts`, `src/lib/pos/restaurant-bill.ts` and `src/app/api/restaurant-orders/[id]/split/route.ts` for persisted shares, service-aware digests, version advancement and exact conservation.
- [ ] T044 [US3] Integrate service evidence and invoice-specific service lines in `src/lib/pos/split-issuance.ts`, `split-terminal.ts`, `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`.
- [ ] T045 [US3] Update `src/components/pos/BillSplitPanel.tsx` and corresponding payment projections to show accepted service shares and prevent part-level removal.

**Checkpoint**: AC-022–AC-028 and AC-060–AC-061 reconcile.

## Phase 7 — US4 Corrections, returns and voids

**Goal**: Reverse the original invoice's accepted service entitlement independently of historical GL availability.

**Independent test**: Return KWD 4.000 then KWD 6.000 food, reconcile KWD 1.000 service and repeat on split, removed and missing-posting invoices.

- [ ] T046 [P] [US4] Add cumulative allocation tests in `src/lib/sales/__tests__/service-charge-return.test.ts`, including AC-031, zero-base split entitlement, current-rate independence and stored-line evidence.
- [ ] T047 [P] [US4] Add at least 20 return scenarios in `src/app/api/__tests__/restaurant-service-charge-returns.pglite.test.ts`. Cover split linkage, rate changes, excess refunds, mixed tenders, loyalty, permissions, removed service, missing original GL and correct service-line linking.
- [ ] T048 [P] [US4] Add cancellation, repeated-void and rollback tests in `src/app/api/__tests__/restaurant-service-charge-void.pglite.test.ts`.
- [ ] T049 [US4] Implement original stored service-line lookup, merchandise-only eligible value and cumulative service entitlement in `src/lib/sales/return-amount.ts`, `split-return.ts`, `return-replay.ts` and `src/lib/pos/restaurant-service-charge.ts`.
- [ ] T050 [US4] Integrate tender caps, loyalty, protected return history and linked service reversal lines into `src/lib/sales/loyalty-return.ts`, `refund-consumption.ts`, `refund-methods.ts` and `src/app/api/sales/route.ts`. Ensure commercial entitlement has no prerequisite GL posting lookup.
- [ ] T051 [US4] Preserve immutable evidence and existing void restrictions in `src/app/api/sales/[id]/route.ts`. Update `src/lib/pos/return-cart.ts` and `src/lib/sales/presentation-total.ts` for return presentation and merchandise-only selection.

**Checkpoint**: AC-029–AC-036 and commercial entitlement portions of AC-082–AC-090 have coverage.

## Phase 8 — US5 GL, receipts and reporting

**Goal**: Typed service income inside existing sales revenue, consistent guest documents and commercial reporting, and accountant-visible missing-posting exceptions.

**Independent test**: Settle KWD 11.000, return KWD 4.400 and reconcile net commercial service KWD 0.600. Repeat with original posting disabled or absent and current posting enabled or disabled.

- [ ] T052 [P] [US5] Write at least 20 posting scenarios in `src/app/api/__tests__/restaurant-service-charge-accounting.pglite.test.ts`, covering both settlement writers, same-account typed lines, account changes, invalid accounts, returns, voids, automatic posting disabled, loyalty, zero-cash and rollback.
- [ ] T053 [P] [US5] Write generic GL identity persistence, historical lookup and reversal tests in `src/lib/accounting/__tests__/service-charge-gl.pglite.test.ts`, including identical account IDs, changed remarks, missing original posting and original cost-center protection.
- [ ] T054 [P] [US5] Write commercial and GL report tests in `src/app/api/__tests__/restaurant-service-charge-reporting.pglite.test.ts`, including exports, tenant timezone, branch filters, invoice counts, permissions, removed bills, service-line exclusions and missing-posting commercial totals.
- [ ] T055 [P] [US5] Add receipt and reprint tests in `src/lib/print/__tests__/service-charge-receipt.test.ts` and `src/components/restaurant/__tests__/service-charge-receipt.test.tsx`. Verify a single financial row, COPY marking, refund signs and absence of internal reason or exception metadata.
- [ ] T056 [US5] Extend typed GL input, insertion, historical line lookup and reversal in `src/lib/accounting/gl.ts`. Preserve existing payment tags and account-lock validation.
- [ ] T057 [US5] Implement same-account service classification in `src/lib/accounting/auto-post.ts`. Update the residual calculation, linked service reversal, existing account refusals and D4 handling for missing or unusable original posting evidence.
- [ ] T058 [US5] Pass accepted service evidence through `src/lib/sales/sale-finalisation.ts`, `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`, including direct return posting and zero-tender cases.
- [ ] T059 [US5] Extend `src/lib/accounting/reports.ts`, `src/app/api/accounting/gl-entries/route.ts`, `src/app/api/reports/general-ledger/route.ts` and both GL pages to expose generic typed classification.
- [ ] T060 [US5] Implement gross, reversed and net service in `src/lib/reports/sales.ts`, sales-summary, daily-sales, POS daily-summary, shift close and relevant restaurant order projections and exports. Aggregate once per invoice.
- [ ] T061 [US5] Update `src/lib/print/saved-receipt.ts`, `types.ts`, `documents.ts`, `src/components/print/templates/ReceiptTemplate.tsx`, `src/components/restaurant/OrderReceipt.tsx`, `src/components/pos/types.ts` and sale detail projections.
- [ ] T062 [US5] Integrate translated service reporting and receipt labels in the daily sales, sales summary, POS daily summary and sale detail pages and corresponding `messages/ar/` and `messages/en/` files.
- [ ] T076 [P] [US4] [US5] Write at least 12 missing-posting return scenarios in `src/app/api/__tests__/restaurant-service-charge-posting-exceptions.pglite.test.ts`. Cover original posting disabled, missing typed credit, unusable attribution, current posting on/off, partial and full returns, split rounding, valid historical evidence, zero service, retries, independent failures and audit rollback.
- [ ] T077 [P] [US5] Add accounting exception report and export tests in `src/app/api/__tests__/service-charge-exceptions-report.pglite.test.ts` and translated presentation tests in `src/app/c/[slug]/accounting/reports/service-charge-exceptions/__tests__/page.test.tsx`. Prove `accounts_manager` access without `viewReports`, cashier refusal, tenant and branch isolation, date filters, exact amounts and visibility without GL vouchers.
- [ ] T078 [US4] [US5] Implement structured historical evidence resolution, return posting basis, durable `servicePostingException` and exactly-once transactional accounting activity in `src/lib/accounting/auto-post.ts`, `src/lib/sales/sale-finalisation.ts`, `src/app/api/sales/route.ts` and `src/lib/utils/activity-log.ts`. Preserve disabled posting and independent accounting failures.
- [ ] T079 [US5] Implement `src/lib/accounting/service-charge-exceptions.ts`, `src/app/api/accounting/service-charge-exceptions/route.ts`, `src/app/c/[slug]/accounting/reports/service-charge-exceptions/page.tsx`, accounting navigation, exports and translations. Source exceptions from return evidence independently of GL voucher presence.

**Checkpoint**: AC-037–AC-045 and AC-082–AC-090 reconcile without a chart change, historical backfill or missing-posting refusal.

## Phase 9 — US6 Offline preparation, removal and recovery

**Goal**: Permit authorized offline service removal with durable local queueing, server-side audit, deterministic conflict handling and protected collection recovery.

**Independent test**: Prepare at 10%, disconnect, remove service, settle, restart and synchronize twice. Repeat after independent server-side changes and inspect cashier feedback and audit outcomes.

- [ ] T063 [P] [US6] Write local pricing and queue tests in `src/lib/pos/__tests__/offline-service-charge.test.ts`, covering restart, evidence loss, existing accepted removals, pending removal persistence, newly created offline orders, later edits, reason validation, storage failure and stale tabs.
- [ ] T064 [P] [US6] Add at least 20 eligible offline cash scenarios in `src/app/api/__tests__/offline-service-charge.pglite.test.ts`, covering historical rates, prior removals, conflicting amounts, replay, late synchronization and review.
- [ ] T065 [P] [US6] Add offline UI tests in `src/components/pos/__tests__/offline-service-charge.test.tsx` for authority, removal dialog, pending status, receipt evidence, specific conflict messages, current server totals and protected collection recovery.
- [ ] T066 [US6] Extend `src/lib/pos/offline/grant.ts`, `snapshot.ts`, `prepare.ts`, `authority.ts`, `pricing.ts`, `local.ts` and `src/lib/validation/schemas/offline-pos.ts` with versioned verified policy, existing-bill evidence and permission-controlled `service.remove` authority.
- [ ] T067 [US6] Integrate calculation and accepted or provisional service state in `src/lib/pos/offline/cash.ts`, `queue.ts`, `store.ts`, `local.ts`, `documents.ts` and `sale-fingerprint.ts`. Persist the immutable removal command and zero-service projection atomically without consuming payment resources.
- [ ] T068 [US6] Pass historical policy through `src/lib/pos/offline/orders.ts`, `intake.ts`, `replay.ts`, `settlement.ts`, `review.ts`, `late.ts`, `late-chain.ts` and `sync.ts`. Preserve collected evidence and enforce review on mismatches.
- [ ] T069 [US6] Update offline snapshot, ready, actions and sync routes, plus `src/components/pos/OfflineBills.tsx`, `OfflinePayment.tsx`, `OfflineTicket.tsx` and `OfflineQueue.tsx`. Display pending, confirmed and rejected removal outcomes and actionable localized messages.
- [ ] T080 [P] [US6] [US7] Add at least 20 offline removal scenarios in `src/app/api/__tests__/offline-service-removal.pglite.test.ts`. Cover original actor, current grants, fresh roles, ordered creation/edit/removal, restart, unchanged acceptance, policy-only change, amount mismatch, changed command identity, identical replay, rejected replay and server audit failure.
- [ ] T081 [P] [US6] [US7] Add conflict matrix tests in `src/app/api/__tests__/offline-service-removal-conflicts.pglite.test.ts`. Independently exercise every changed-bill condition from `spec.md`, including equal-total version changes, split then undo, issuance, partial collection, existing removal, protection, cancellation, restricted scope and revoked access.
- [ ] T082 [P] [US6] Add dependent payment and recovery tests in `src/app/api/__tests__/offline-service-removal-recovery.pglite.test.ts`. Cover captured cash, credit, terminal evidence, blocked or rejected parents, unchanged receipts, exposure protection, late shifts, no automatic difference collection and no duplicate financial effects.
- [ ] T083 [US6] [US7] Dispatch `service.remove` explicitly in `src/lib/pos/offline/replay.ts` and integrate the shared `src/lib/pos/restaurant-service-removal.ts` transition. Resolve exact confirmed predecessor identity/version, check independent changes, preserve stable reason codes and commit one accepted activity with original operator attribution.
- [ ] T084 [US6] [US7] Implement terminal conflict outcomes, authorized server refresh, same-chain payment ordering and protected descendant handling in `src/lib/pos/offline/replay.ts`, `sync.ts`, `review.ts`, `cash-guard.ts`, `settlement.ts`, `intake.ts` and `late-chain.ts`. Preserve immutable rejected evidence and forbid automatic rebasing.
- [ ] T085 [US6] Complete translated local storage errors, reason-specific cashier explanations, pending removal indicators, review instructions and scoped amount comparisons in the offline bill and queue components and `messages/ar/` and `messages/en/` counterparts.

**Checkpoint**: AC-047–AC-052 and AC-071–AC-081 reconcile. Offline removal is durable, authorized, auditable and safe under server conflicts.

## Phase 10 — Cross-cutting verification and delivery

- [ ] T070 [P] Add real race tests in `src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts` for removal versus removal, settlement, split confirmation, payment protection, offline replay versus independent edits and concurrent over-refunds. Use only local throwaway PostgreSQL where PGlite cannot establish the race.
- [ ] T071 [P] Complete the 60-bill consistency matrix and failure-injection tests in `src/app/api/__tests__/restaurant-service-charge-regression.pglite.test.ts`. Include legacy orders, historical invoices, two tenants, scoped branches, service-line consumer compatibility, offline conflicts, missing-posting exceptions and atomic failures.
- [ ] T072 [P] Complete Arabic/English component and browser coverage for changed screens in `e2e/tests/restaurant-service-charge.spec.ts`. Verify 390, 820, 1024 and 1440 px, touch targets, dialogs, RTL/LTR, receipt readability, offline rejection explanations, accountant markers and no extra ordinary checkout step.
- [ ] T073 Audit translations, scope predicates, serialized values, absence of guest-facing reasons, service-line exclusions, existing account configuration, report permissions, protected offline recovery and migration compatibility across `src/`, `messages/` and `drizzle/`.
- [ ] T074 Reconcile the final AC matrix, implementation evidence, risk disposition and constitution check in `specs/019-service-charge/analyze.md`. Confirm the final migration number with the PM in merge order (currently `0185` on this branch), check the SQL, snapshot and journal entry, and verify generic classification and all owner decisions against the delivered implementation.
- [ ] T075 Complete the four constitutional gates, independent heavy-tier review, debate, findings resolution and GitHub Codex review under `docs/pospay/PIPELINE.md`. The orchestrator owns commits and the PM coordinates merge.

## Acceptance Criteria → Test Task Mapping

Every AC below maps to at least one explicit test task.

| AC | Test task IDs |
|---|---|
| AC-001 | T014, T019 |
| AC-002 | T014, T019 |
| AC-003 | T014, T015 |
| AC-004 | T007, T008, T014 |
| AC-005 | T014, T015 |
| AC-006 | T014 |
| AC-007 | T014 |
| AC-008 | T007, T020, T022 |
| AC-009 | T019, T022 |
| AC-010 | T007, T019, T020 |
| AC-011 | T007, T019 |
| AC-012 | T007, T020 |
| AC-013 | T007 |
| AC-014 | T007, T019 |
| AC-015 | T020 |
| AC-016 | T008, T020 |
| AC-017 | T019 |
| AC-018 | T005, T020, T022 |
| AC-019 | T020 |
| AC-020 | T020 |
| AC-021 | T021, T070 |
| AC-022 | T040, T041 |
| AC-023 | T040, T041 |
| AC-024 | T040, T041 |
| AC-025 | T041 |
| AC-026 | T041 |
| AC-027 | T041 |
| AC-028 | T041 |
| AC-029 | T019 |
| AC-030 | T046, T047 |
| AC-031 | T046, T047 |
| AC-032 | T047 |
| AC-033 | T047 |
| AC-034 | T047, T052 |
| AC-035 | T048, T052 |
| AC-036 | T047, T048, T052 |
| AC-037 | T055, T072 |
| AC-038 | T055 |
| AC-039 | T052, T053 |
| AC-040 | T052, T053, T076 |
| AC-041 | T020, T052 |
| AC-042 | T052, T071 |
| AC-043 | T054 |
| AC-044 | T054 |
| AC-045 | T054 |
| AC-046 | T065, T072, T077 |
| AC-047 | T063, T064, T065 |
| AC-048 | T064 |
| AC-049 | T064 |
| AC-050 | T063, T064 |
| AC-051 | T063, T065, T080 |
| AC-052 | T063, T064, T080 |
| AC-053 | T029, T030 |
| AC-054 | T029, T030 |
| AC-055 | T029, T030 |
| AC-056 | T008, T030, T033 |
| AC-057 | T032 |
| AC-058 | T019, T030, T080 |
| AC-059 | T008, T030 |
| AC-060 | T031, T041 |
| AC-061 | T031, T041 |
| AC-062 | T031 |
| AC-063 | T021, T031 |
| AC-064 | T030, T032 |
| AC-065 | T030 |
| AC-066 | T029, T033 |
| AC-067 | T030, T032, T070 |
| AC-068 | T006, T071, T077, T081 |
| AC-069 | T005, T071, T076 |
| AC-070 | T048, T052, T071, T076 |
| AC-071 | T032, T063, T065, T080 |
| AC-072 | T063, T064, T080, T082 |
| AC-073 | T029, T063, T065, T080 |
| AC-074 | T008, T063, T065 |
| AC-075 | T065, T081 |
| AC-076 | T019, T070, T081 |
| AC-077 | T021, T031, T065, T081 |
| AC-078 | T032, T070, T081 |
| AC-079 | T064, T080 |
| AC-080 | T065, T081, T082 |
| AC-081 | T032, T080, T081, T082 |
| AC-082 | T047, T076, T077 |
| AC-083 | T052, T053, T076, T077 |
| AC-084 | T047, T076, T077 |
| AC-085 | T046, T047, T076 |
| AC-086 | T041, T046, T047, T076 |
| AC-087 | T006, T077, T072 |
| AC-088 | T054, T076, T077 |
| AC-089 | T047, T052, T053, T076 |
| AC-090 | T047, T052, T071, T076 |

## Dependencies and Execution Order

```text
Setup and recorded decisions
  → Foundational schema and calculation
  → US1 Configuration
  → US2 Accepted bill and checkout
  → US7 Removal
  → US3 Split integration
  → US4 Returns and voids
  → US5 GL, receipts and accounting exceptions
  → US6 Offline trading and removal reconciliation
  → Cross-cutting verification
```

Task IDs T076–T085 extend the original task list. Their phase placement determines execution order.

### Story dependencies

| Story | Required predecessors | Independent work |
|---|---|---|
| US1 | Foundation | Settings API and component tests |
| US2 | Foundation, US1 policy contract | Calculation, presentation and settlement tests |
| US7 | Foundation, US2 accepted bill contract | Permission, audit and UI tests |
| US3 | US2, US7 removal contract | Pure allocation tests |
| US4 | US2, US3, stored service-line contract | Cumulative entitlement and tender tests |
| US5 | US2, US3, US4 | GL discriminator, receipt and exception-report tests |
| US6 | US1, US2, US7, final settlement contract | Snapshot, queue, conflict and recovery tests |

### Additional dependency rules

- T005–T008 precede T009–T013.
- T020 must establish service-line expectations before T026.
- T021 precedes T027 and informs any required payment-reference additions in T009–T010.
- T029–T033 precede T034–T039.
- T046–T048 precede T049–T051.
- T076 precedes the D4 implementation portions of T057, T058 and T078.
- T077 precedes T079.
- T063–T065 and T080–T082 precede the corresponding offline implementation work.
- T083 depends on the shared removal transition in T036–T038 and verified offline authority in T066.
- T084 depends on T067, T068 and T083.
- T085 depends on the final offline outcome contract.
- T070–T075 complete verification and delivery after integration.

### Parallel examples

| Story | Parallel test tasks |
|---|---|
| US1 | T014 and T015 |
| US2 | T019, T020, T021 and T022 |
| US7 | T029 through T033 |
| US3 | T040 and T041 |
| US4 | T046 through T048 and T076 |
| US5 | T052 through T055, T076 and T077 |
| US6 | T063 through T065 and T080 through T082 |

Serialize implementation changes touching `schema.ts`, restaurant bill calculation, sales settlement, accounting posting, offline replay and shared translations.

## Implementation Strategy

**First independently demonstrable increment**: US1 and US2 with exact accepted pricing, generic stored invoice lines and both checkout paths using isolated fixtures.

**Second increment**: US7 with transactional removal, authorization and lifecycle enforcement.

**Third increment**: US3–US5 with allocation, invoice-based reversal, GL classification, accounting exceptions and receipt reconciliation.

**Fourth increment**: US6 with authorized offline removal, durable queueing, conflict recovery and full cross-cutting verification.

Do not enable the charge for production trading before all financial, reporting, removal and offline acceptance conditions are satisfied.

## Task Summary

| Metric | Count |
|---|---:|
| Total tasks | 85 |
| Documentation decisions incorporated | 2 |
| Remaining implementation, test and delivery tasks | 83 |
| User stories | 7 |
| Acceptance criteria | 90 |
| Acceptance criteria mapped to test tasks | 90 |
| Functional requirements | 50 |
| Success criteria | 13 |

The checked documentation tasks describe decisions incorporated in these artifacts. They do not represent executed implementation or runtime verification.

