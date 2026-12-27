# Tasks: Restaurant delivery platforms — Phase 1 (station 5.8 part 1)

**Input**: `specs/023-delivery-platforms-p1/spec.md` and `specs/023-delivery-platforms-p1/plan.md`

**Tier**: Heavy

**Migration**: `0192_restaurant_delivery_platforms.sql`, actual number assigned by PM.

**Tests**: Required. Establish the relevant failing tests before implementing behavior. Use two-tenant PGlite for persistence.

`[P]` identifies independently executable work after its prerequisites. It does not authorize concurrent edits to shared files.

New filenames are proposed. Outside Slice 1 no implementation, migration or test execution is claimed.

**Slice 1 status (2026-12-26)**: `T004`–`T011` and `T013` are implemented on branch `feat/023-delivery-platforms-s1` and wait for the repository gates and the shared review. Their boxes are checked for the code only: a checked box here is not a passed gate. The first shared review round was answered by hardening the guards of `drizzle/0192_restaurant_delivery_platforms.sql`, by live schemas that fail closed on every platform command, and by the readers of the station. `T012` and every task from Phase 3 on are not started.

## Phase 1 — Setup and integration inventory

- [ ] T001 Verify the integration head, owner decisions Q1–Q8 and the implementation boundaries of `specs/019-service-charge/plan.md`, `specs/020-delivery-zones-hours/plan.md` and `specs/023-delivery-platforms-p1/plan.md`.
- [ ] T002 [P] Inventory all restaurant identity, payment defaults, return fallbacks, stock restoration, reporting, print and offline consumers in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/offline/` and `src/lib/reports/sales.ts`. Record the implementation inventory in `specs/023-delivery-platforms-p1/plan.md`.
- [ ] T003 [P] Review `AGENTS.md`, `.agents/skills/ui-sdk/SKILL.md`, the applicable `node_modules/next/dist/docs/` guides and ui-sdk documentation before implementation.
- [x] T004 [P] Establish shared two-tenant, two-branch fixtures in `src/lib/db/test-support/delivery-platform-fixture.ts`, extending `restaurant-fixture.ts`, `offline-fixture.ts` and `shift-checkout.ts` with roles, rates, stock, tax, accounting and historical orders. **Slice 1 — implemented 2026-12-26, pending CI/review**

**Checkpoint**: The implementation baseline, supported permission behavior and fixture inventory are established.

## Phase 2 — Foundational schema, contracts and transaction discipline

- [x] T005 [P] Write migration compatibility tests in `src/lib/db/__tests__/delivery-platform-migration.pglite.test.ts` for additive defaults, immutable identity, permanent uniqueness, source shapes, branch configurations, financial evidence, disabled configurations and historical direct orders. **Slice 1 — implemented 2026-12-26, pending CI/review**
- [x] T006 [P] Write two-tenant isolation and grant tests in `src/lib/db/__tests__/delivery-platform-isolation.pglite.test.ts` for all new tables, cross-tenant references, branch policies, commercial evidence, platform orders, sale lines, corrections and waste links. **Slice 1 — implemented 2026-12-26, pending CI/review**
- [x] T007 [P] Write strict schema and refusal tests in `src/lib/validation/schemas/__tests__/delivery-platforms.test.ts` covering all platform inputs, reference normalization, monetary precision, invalid origin, unsupported collection, identity changes and stable refusal codes. **Slice 1 — implemented 2026-12-26, pending CI/review**
- [x] T008 Implement the catalogue, branch configuration, order fields, accounting mapping, sale marker, financial and line evidence, waste linkage and applicable composite references from `plan.md` §§5.1–5.8 in `src/lib/db/schema.ts`. **Slice 1 — implemented 2026-12-26, pending CI/review**
- [x] T009 Obtain the PM-assigned migration number. Implement `drizzle/0192_restaurant_delivery_platforms.sql`, `drizzle/meta/0192_snapshot.json` and `drizzle/meta/_journal.json` according to `plan.md` §5.10, including immutable guards, indexes, forced RLS and minimized grants. **Slice 1 — implemented 2026-12-26, pending CI/review**
- [x] T010 Update `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/test-support/replay-pglite.ts` and `src/lib/db/test-support/app-user-grant-expectations.ts`. Verify T005 and T006 against the actual migration. **Slice 1 — implemented 2026-12-26, pending CI/review**
- [x] T011 Implement strict platform schemas in `src/lib/validation/schemas/delivery-platforms.ts`, `src/lib/validation/schemas/restaurant.ts` and `src/lib/validation/schemas/sales.ts`. Preserve legacy request compatibility while discriminating platform commands. **Slice 1 — implemented 2026-12-26, pending CI/review**
- [ ] T012 Document the coordinated platform policy lock position and operation sequences in `docs/pospay/LOCK_ORDER.md`. Verify integration with the actual station 020 lock position and storage-tracked table set before adding business writers.
- [x] T013 Implement shared immutable source recognition, scoped lookup and platform refusal helpers in `src/lib/pos/delivery-platform.ts` and apply the existing `AbortWrite` transaction behavior from `src/lib/pos/restaurant-bill.ts`. **Slice 1 — implemented 2026-12-26, pending CI/review**

**Checkpoint**: The schema can represent the feature without reclassifying any historical sale or enabling an ordinary platform payment method.

## Phase 3 — US1 Configure platforms and authority

**Goal**: Owner-managed catalogue and branch-specific commission rates with fail-closed role access.

**Independent test**: Enable different rates in two branches, reject unauthorized changes, change a rate while an order is open and disable a platform.

- [ ] T014 [P] [US1] Write configuration route tests in `src/app/api/__tests__/delivery-platform-settings.pglite.test.ts` for restaurant eligibility, owner-only access, arbitrary names, duplicate names, percentage boundaries, branch scope, stale revisions, rate changes, deactivation and atomic audit.
- [ ] T015 [P] [US1] Write effective capability tests in `src/lib/pos/__tests__/delivery-platform-access.test.ts` and `src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts` covering base roles, custom roles, overrides, revoked grants, disabled modules and tenant/user changes.
- [ ] T016 [P] [US1] Write fail-closed client tests in `src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx` for loading, omitted capabilities, stale maps, failed refresh, `503`, identity changes, late responses and commercial-value removal.
- [ ] T017 [P] [US1] Write owner settings UI tests in `src/components/restaurant/__tests__/DeliveryPlatformSettings.test.tsx` covering branch availability, exact rate entry, disabled states, revision conflict and cashier catalogue confidentiality.
- [ ] T018 [US1] Implement `src/lib/pos/delivery-platform-access.ts` with the role and effective authority matrix from `plan.md` §6. Reuse `src/lib/auth/roles.ts`, `src/lib/auth/require-fresh-permission.ts` and `src/lib/pos/restaurant-order-type-access.ts`.
- [ ] T019 [US1] Extend `src/app/api/role-permissions/effective/route.ts`, `src/hooks/useEffectivePermissions.ts` and `src/hooks/usePermission.ts` with server-computed platform capabilities, current-identity binding and fail-closed access.
- [ ] T020 [US1] Implement catalogue and policy services in `src/lib/pos/delivery-platform-settings.ts` with exact basis-point parsing, canonical name uniqueness, sorted configuration locking, revisions and transactional `logActivityTx`.
- [ ] T021 [US1] Add `src/app/api/restaurant/delivery-platforms/route.ts`, `src/app/api/restaurant/delivery-platforms/[id]/route.ts` and `src/app/api/restaurant/delivery-platforms/available/route.ts`. Separate owner detail from eligible cashier options.
- [ ] T022 [US1] Implement owner settings UI in `src/components/restaurant/DeliveryPlatformSettings.tsx`, `src/components/restaurant/DeliveryPlatformBranchTable.tsx` and `src/app/c/[slug]/settings/page.tsx`. Add Arabic and English settings translations.
- [ ] T023 [US1] Extend `src/app/api/accounting/settings/route.ts` and `src/app/c/[slug]/accounting/settings/page.tsx` with owner-controlled platform clearing mapping. Require valid tenant-owned posting references.

**Checkpoint**: Owner configuration and cashier platform discovery are independently testable. Generic report or settings permissions cannot grant prohibited access.

## Phase 4 — US2 Manual order identity and duplicate recovery

**Goal**: One permanent platform business identity, usable from POS and Orders.

**Independent test**: Enter, locate, park, resume and recover the same platform order across registers and compare with direct delivery.

- [ ] T024 [P] [US2] Write creation and identity tests in `src/app/api/__tests__/delivery-platform-orders.pglite.test.ts` covering manual entry, required references, whitespace, case, leading zeros, mixed text, business identity scope, duplicate opening and permanent reservation across terminal states.
- [ ] T025 [P] [US2] Write mutation and isolation tests in `src/app/api/__tests__/delivery-platform-order-guards.pglite.test.ts` covering waiter, chef, custom-role admission, immutable source, unauthorized references, physical delete, stale version and stored-type enforcement.
- [ ] T026 [P] [US2] Write running-bill and recovery UI tests in `src/components/restaurant/__tests__/DeliveryPlatformEntry.test.tsx` covering POS/Orders parity, duplicate navigation, platform selection, missing contact fields, reference search and resume.
- [ ] T027 [P] [US2] Add duplicate creation and initial policy acceptance races in `src/lib/pos/__tests__/delivery-platform-concurrency.pg.test.ts` following the isolated PostgreSQL restriction in `plan.md` §14.3.
- [ ] T028 [US2] Implement canonical reference validation and scoped creation in `src/lib/pos/delivery-platform.ts` and `src/app/api/restaurant-orders/route.ts`. Lock platform configuration before `RO` allocation and rely on the permanent unique index for final conflict arbitration.
- [ ] T029 [US2] Extend `src/app/api/restaurant-orders/route.ts` GET and `src/app/api/restaurant-orders/[id]/route.ts` GET with scoped platform/reference lookup, accepted identity and cashier-safe projections.

  **Scope exception of Slice 1, sustained (Sol review 2, P1 #4; owner-approved in review round 4, 2026-12-26)**: Slice 1 adds the platform columns to `restaurant_orders` and leaves both GET routes and the `omitInternalDeliveryEvidence` projection that `src/lib/pos/restaurant-kitchen.ts` applies untouched. That projection removes `deliveryDraftConfirmation` only, so an answer that spreads a whole order row would carry `platformCommissionBps` and every other commercial platform field to a cashier as soon as a platform order exists. The exception holds only while the live create route keeps its fail-closed guard. `T029` (Slice 3, US2) is a mandatory blocker before any live route adopts `createPlatformAwareRestaurantOrderSchema`: it strips `platformCommissionBps` and all commercial platform fields from `GET /api/restaurant-orders`, from `GET /api/restaurant-orders/[id]` and from `omitInternalDeliveryEvidence`, and proves the strip with negative cashier-projection tests (no answer to a cashier names a commission, a rate, a policy revision or a platform money field). Until `T029` passes, the live create route reads `createRestaurantOrderSchema`.

- [ ] T030 [US2] Enforce permanent identity and stale-version checks in `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/items/route.ts`, `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` and `src/app/api/restaurant-orders/[id]/resume/route.ts`.
- [ ] T031 [US2] Extend `src/lib/pos/restaurant-open-orders.ts` and `src/lib/pos/restaurant-queue.ts` with confirmed platform identity, authorized recovery, existing-order selection and preserved park/resume behavior.
- [ ] T032 [US2] Implement `src/components/restaurant/DeliveryPlatformEntry.tsx` and `src/components/restaurant/DeliveryPlatformIdentity.tsx`. Integrate `src/components/pos/DeliveryOrderFields.tsx`, `src/app/c/[slug]/pos/page.tsx` and `src/app/c/[slug]/restaurant/orders/page.tsx`.
- [ ] T033 [US2] Integrate `src/components/pos/OpenOrdersDialog.tsx`, `src/components/pos/RunningBillsModal.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx` with platform discovery, saved references, cashier-safe prices and current-state conflict review.

**Checkpoint**: Manual entry works without a customer address or restaurant driver. No duplicate identity is released by cancellation, refund, void, rename or deletion.

## Phase 5 — US3 Selling prices, restaurant discounts, tax and commission

**Goal**: Exact restaurant selling amounts and stable estimated commission.

**Independent test**: Reconcile ordinary catalogue prices, approved overrides, funded discounts, mixed taxes, modifiers and KWD rounding.

- [ ] T034 [P] [US3] Write pure financial tests in `src/lib/pos/__tests__/delivery-platform-money.test.ts` covering currency precision, 0% and 100% rates, half-up commission, combined base rounding, zero basis, tax-inclusive pricing and proportional residuals.
- [ ] T035 [P] [US3] Write persisted pricing and checkout tests in `src/lib/pos/__tests__/delivery-platform-bill.pglite.test.ts` covering modifier-inclusive prices, restaurant and platform discounts, profile restrictions, unchanged approved prices, item eligibility, fee exclusion and mismatched checkout evidence.
- [ ] T036 [P] [US3] Write price and promotion component tests in `src/components/restaurant/__tests__/DeliveryPlatformPricing.test.tsx` for price authority, discount limits, funded-portion explanation, tax presentation and zero-value confirmation.
- [ ] T037 [US3] Implement `src/lib/pos/delivery-platform-money.ts` using existing bigint money primitives and the original basis, order-level commission and cumulative reversal rules in `plan.md` §9.1.
- [ ] T038 [US3] Extend `src/lib/pos/restaurant-bill.ts` `acceptedLine`, `priceBill`, `acceptedSettlement` and `verifyCheckout` for platform source, exact allocations, profile controls, tax evidence and zero restaurant delivery/service/tip amounts.
- [ ] T039 [US3] Integrate pricing validation into `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and item mutation routes. Preserve accepted selling prices across menu changes.
- [ ] T040 [US3] Implement platform-specific pricing and promotion inputs in `src/components/pos/CartPanel.tsx` and `src/components/restaurant/DeliveryPlatformEntry.tsx` with translations in `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: The financial matrix reproduces the approved KWD 10.500 invoice, KWD 2.000 commission and KWD 8.500 estimated proceeds without changing ordinary tax rules.

## Phase 6 — US4 Kitchen, fulfilment and receipts

**Goal**: Existing preparation integrity with narrow kitchen content and a saved platform-paid guest invoice.

**Independent test**: Send, amend, withdraw, complete and reprint platform work under every output configuration.

- [ ] T041 [P] [US4] Write kitchen integration tests in `src/app/api/__tests__/delivery-platform-kitchen.pglite.test.ts` for item-only platform projections, outstanding quantities, retractions, automatic remaining submission, active paid work and preparation authority.
- [ ] T042 [P] [US4] Write dispatch and branch output tests in `src/app/api/__tests__/delivery-platform-fulfilment.pglite.test.ts` for driver exclusion, all output modes, original identity on historical batches and zero financial effects of preparation.
- [ ] T043 [P] [US4] Write kitchen and saved receipt tests in `src/lib/print/__tests__/delivery-platform-documents.test.ts` covering 58 mm, 80 mm, COPY, VOID, external reference escaping, hidden customer data, hidden prices in kitchen documents and absent payment QR.
- [ ] T044 [P] [US4] Write presentation tests in `src/components/restaurant/__tests__/DeliveryPlatformKitchen.test.tsx` covering the platform KDS card, delivery tracker exclusion, payment independence and bilingual identifiers.
- [ ] T045 [US4] Extend `src/lib/pos/restaurant-kitchen.ts` with narrow public platform projections while preserving operational IDs, `submitHeld`, `withdraw`, preparation transitions and `settleKitchen`.
- [ ] T046 [US4] Update `src/app/api/kitchen-orders/route.ts`, `src/app/api/kitchen-orders/[id]/route.ts`, item preparation, print and retraction routes to return only allowed platform kitchen data.
- [ ] T047 [US4] Integrate platform kitchen cards, corrections and dispatch exclusion in `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/app/c/[slug]/restaurant/deliveries/page.tsx`, `src/components/restaurant/DeliveryStatusTracker.tsx` and `src/components/restaurant/Retractions.tsx`.
- [ ] T048 [US4] Implement platform kitchen documents and saved guest receipts in `src/lib/print/documents.ts`, `src/lib/print/saved-receipt.ts`, `src/lib/print/template-renderer.ts`, `src/components/print/templates/ReceiptTemplate.tsx` and `src/components/restaurant/OrderReceipt.tsx`. Preserve explicit printing and existing device rules.

**Checkpoint**: Kitchen output complies with Q6 at the API and rendering boundaries. The guest receipt never requests a second payment.

## Phase 7 — US5 Platform collection, invoicing and inventory

**Goal**: One completed restaurant invoice and gross platform claim with zero physical cash movement.

**Independent test**: Complete the same bill from POS and Orders, compare financial and stock evidence and verify rollback and replay.

- [ ] T049 [P] [US5] Write collection and financial parity tests in `src/app/api/__tests__/delivery-platform-settlement.pglite.test.ts` covering explicit confirmation, zero totals, POS/Orders equivalence, gross entitlement, inventory, warehouse, applicable shift controls and single-invoice linkage.
- [ ] T050 [P] [US5] Write collection exclusion tests in `src/app/api/__tests__/delivery-platform-payment-guards.pglite.test.ts` covering cash defaults, mixed tender, split, payment links, provider attempts, gift cards, loyalty, customer credit, secondary payments and missing or revoked authority.
- [ ] T051 [P] [US5] Write drawer tests in `src/lib/pos/__tests__/delivery-platform-shift.pglite.test.ts` for platform-only shifts, mixed direct cash, returns, zero orders, closing balances and expected physical cash.
- [ ] T052 [P] [US5] Write transaction rollback and replay tests in `src/app/api/__tests__/delivery-platform-atomicity.pglite.test.ts` for failed stock, sale line, kitchen, entitlement, GL, audit and idempotency completion writes.
- [ ] T053 [P] [US5] Write confirmation component tests in `src/components/restaurant/__tests__/PlatformCollectionConfirmation.test.tsx` for explicit action, amount evidence, blocked alternative tenders, disabled/stale authority and recovery.
- [ ] T054 [US5] Extend `src/lib/pos/__tests__/delivery-platform-concurrency.pg.test.ts` with two-register completion, send-versus-settlement, existing protected attempts, shift closure and stock contention cases.
- [ ] T055 [US5] Implement the shared transaction-oriented collection service in `src/lib/sales/delivery-platform-settlement.ts` using `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/restaurant-kitchen.ts` and `src/lib/sales/sale-finalisation.ts`.
- [ ] T056 [US5] Integrate the explicit platform collection branch in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` before ordinary cash defaults. Persist original and line financial evidence from `plan.md` §§5.6–5.7.
- [ ] T057 [US5] Reject platform splitting and ordinary payment initiation in `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/app/api/pos/payment-attempts/route.ts`, `src/app/api/sales/[id]/payments/route.ts` and the linked payment-link routes.
- [ ] T058 [US5] Guard applicable direct payment and allocation entry points in `src/app/api/payments/` and `src/app/api/accounting/payment-entries/`. Exclude platform claims from ordinary customer payment applicability.
- [ ] T059 [US5] Preserve physical cash computation in `src/lib/pos/shift-drawer-cash.ts`, `src/lib/utils/pos-calculations.ts` and `src/app/api/pos-opening-entries/[id]/close/route.ts`. Add a distinct non-drawer platform summary where applicable.
- [ ] T060 [US5] Implement `src/components/restaurant/PlatformCollectionConfirmation.tsx` and integrate `src/components/pos/POSPaymentModal.tsx`, `src/components/restaurant/OrderSettleDialog.tsx` and the cashier completion flow.

**Checkpoint**: A platform invoice settles the guest balance and creates its gross claim without any ordinary tender. Hold production readiness until US6 accounting and US7 reversal verification pass.

## Phase 8 — US6 Commercial reporting and accounting

**Goal**: Exact financial reporting, gross clearing recognition and commercial confidentiality.

**Independent test**: Reconcile multiple platforms, branches, date boundaries, discounts, returns, voids and automatic posting settings.

- [ ] T061 [P] [US6] Write GL integration tests in `src/lib/accounting/__tests__/delivery-platform-gl.pglite.test.ts` for gross clearing, ordinary revenue and tax, COGS, missing or foreign accounts, automatic posting off, original mapping changes and absence of commission expense.
- [ ] T062 [P] [US6] Write report aggregation tests in `src/lib/reports/__tests__/restaurant-delivery-platforms.pglite.test.ts` for operational cohorts, multiple lines, linked returns, void exclusion, rate changes, return-only periods and tenant-local midnight.
- [ ] T063 [P] [US6] Write report route and export tests in `src/app/api/__tests__/delivery-platform-reports.pglite.test.ts` for owner/manager authority, custom roles, restricted branches, filters, pagination, drill-down, export parity and commercial redaction.
- [ ] T064 [P] [US6] Write ordinary report reconciliation tests in `src/app/api/__tests__/delivery-platform-report-compatibility.pglite.test.ts` covering sales, daily summaries, payment collection, shift totals, tax and existing exports.
- [ ] T065 [P] [US6] Write commercial report component tests in `src/app/c/[slug]/accounting/reports/restaurant-delivery-platforms/__tests__/page.test.tsx` for estimates, negative return-only periods, denied, loading and empty states, scoped filters and export eligibility.
- [ ] T066 [US6] Implement platform clearing resolution and balanced collection posting in `src/lib/accounting/auto-post.ts` using `src/lib/accounting/gl.ts`. Fail closed before financial commit for invalid mappings.
- [ ] T067 [US6] Connect posting outcomes to `src/lib/sales/delivery-platform-settlement.ts`, preserving original account identity, posting status and transactional financial evidence.
- [ ] T068 [US6] Implement `src/lib/reports/restaurant-delivery-platforms.ts` with independent order, invoice, return and void datasets. Aggregate exact accepted values at document grain before combining totals.
- [ ] T069 [US6] Implement `src/app/api/reports/restaurant-delivery-platforms/route.ts` with scoped summary, detail, date handling and export from the same authorized report query.
- [ ] T070 [US6] Integrate platform classification into `src/lib/reports/sales.ts`, `src/app/api/reports/daily-sales/route.ts`, `src/app/api/reports/sales-summary/route.ts`, `src/app/api/reports/payment-collection/route.ts`, `src/app/api/reports/tax-report/route.ts` and `src/app/api/pos-daily-summary/route.ts`.
- [ ] T071 [US6] Implement `src/app/c/[slug]/accounting/reports/restaurant-delivery-platforms/page.tsx`, its navigation in `src/app/c/[slug]/reports/page.tsx` and `src/lib/navigation/module-sidebar.ts`, and the corresponding Arabic and English report translations.
- [ ] T072 [US6] Apply cashier-safe projections and commercial filtering to `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/activity-logs/route.ts` and `src/app/api/document-activity/route.ts`. Verify that ordinary operational reads do not expose protected rates.

**Checkpoint**: Commercial reports reconcile to immutable evidence and GL recognizes gross entitlement without posting estimated commission.

## Phase 9 — US7 Corrections, cancellation, refund, void and waste

**Goal**: Bounded financial corrections with actual inventory disposition and no customer cash payout.

**Independent test**: Cancel before and after kitchen submission, record repeated partial refunds, reconcile commission residuals, void an erroneous invoice and inspect waste.

- [ ] T073 [P] [US7] Write cancellation tests in `src/app/api/__tests__/delivery-platform-cancellation.pglite.test.ts` for unsent cashier cancellation, post-submission permission and reason, fully withdrawn history, kitchen retractions, permanent reference and completed-order refusal.
- [ ] T074 [P] [US7] Write return persistence tests in `src/app/api/__tests__/delivery-platform-returns.pglite.test.ts` for external confirmation, original invoice and line linkage, `processReturns`, ordinary tender exclusion, credit exclusion, cumulative limits, changed catalogue and zero cash.
- [ ] T075 [P] [US7] Write void tests in `src/app/api/__tests__/delivery-platform-void.pglite.test.ts` for recorded error confirmation, `voidSales`, original posting reversal, repeated void, active returns, retained order identity and prevention of reopened platform bills.
- [ ] T076 [P] [US7] Write inventory disposition tests in `src/lib/sales/__tests__/delivery-platform-disposition.pglite.test.ts` for waste, authorized restock, partial mixed dispositions, duplicate waste protection, stock valuation and rollback.
- [ ] T077 [P] [US7] Write exact return allocation tests in `src/lib/sales/__tests__/delivery-platform-return-money.test.ts` for original discount, inclusive/exclusive tax, identical item IDs, rate changes, zero basis and KWD 0.333/0.334/0.333 residuals.
- [ ] T078 [P] [US7] Write manager correction UI tests in `src/components/restaurant/__tests__/PlatformFinancialCorrection.test.tsx` covering eligibility, reason, external confirmation, disposition, original evidence and unavailable ordinary refund methods.
- [ ] T079 [US7] Extend `src/lib/pos/__tests__/delivery-platform-concurrency.pg.test.ts` with post-send cancellation, return-versus-return and return-versus-void races.
- [ ] T080 [US7] Implement history-aware pre-send and post-send cancellation in `src/app/api/restaurant-orders/[id]/route.ts` using `src/lib/pos/restaurant-kitchen.ts`. Preserve reasoned retractions after any confirmed submission.
- [ ] T081 [US7] Implement `src/lib/sales/delivery-platform-return.ts` using `src/lib/sales/return-amount.ts`, original line evidence and `src/lib/pos/delivery-platform-money.ts`. Reject ordinary refund defaults before tender planning.
- [ ] T082 [US7] Implement `src/lib/sales/delivery-platform-disposition.ts` with stock and waste transaction integration in `src/lib/sales/sale-finalisation.ts`. Preserve existing independent waste-log authorization in `src/app/api/waste-log/route.ts`.
- [ ] T083 [US7] Integrate platform returns in `src/app/api/sales/route.ts` and `src/lib/sales/return-replay.ts` with bounded original entitlement, confirmed external refund, financial rows, inventory disposition, activity and idempotency.
- [ ] T084 [US7] Implement the platform-specific void branch in `src/app/api/sales/[id]/route.ts`. Preserve existing active-return and repeated-void protections, original order linkage and deterministic stock locking.
- [ ] T085 [US7] Implement actual original platform clearing and accounting reversals in `src/lib/accounting/auto-post.ts` and `src/lib/accounting/gl.ts`, including original mapping changes, missing posting evidence and zero estimated-expense effects.
- [ ] T086 [US7] Implement `src/components/restaurant/PlatformRefundDialog.tsx`, `src/components/restaurant/PlatformVoidConfirmation.tsx` and `src/components/restaurant/PlatformDispositionFields.tsx`. Integrate with `src/components/pos/ReturnLookupModal.tsx` and `src/app/c/[slug]/sales/page.tsx`.
- [ ] T087 [US7] Verify reasoned correction activity and protected disclosure through `src/lib/utils/activity-log.ts`, linked document records and `src/app/api/reports/restaurant-delivery-platforms/route.ts`.

**Checkpoint**: The original sale, financial allocations, inventory and accounting reconcile through cancellation, partial return, full return and eligible void. No correction activates a restaurant customer payment path.

## Phase 10 — US8 Online-only operation and recovery

**Goal**: Platform commands recover safely after connection loss without changing ordinary offline operation.

**Independent test**: Disconnect before and after each consequential write, resume the original request and verify zero platform commands in ordinary offline replay.

- [ ] T088 [P] [US8] Write client eligibility tests in `src/lib/pos/__tests__/delivery-platform-offline.test.ts` for offline creation, saved zero-fee orders, mutation, kitchen, settlement, refund and void exclusion.
- [ ] T089 [P] [US8] Write prepared-command and replay tests in `src/app/api/__tests__/delivery-platform-offline.pglite.test.ts` covering stored source detection, parent resolution, stale requests, zero-fee delivery, credit, terminal, late and reviewed execution.
- [ ] T090 [P] [US8] Write online intent tests in `src/lib/pos/__tests__/delivery-platform-recovery.test.ts` covering initial creation without order ID, missing durable storage, lost response, retry with identical body and key, identity changes, expiry and competing-action prevention.
- [ ] T091 [P] [US8] Write server replay tests in `src/app/api/__tests__/delivery-platform-replay.pglite.test.ts` for successful and refused creation, send, edit, cancellation, settlement, return and void, actor isolation, revoked permission, changed body and branch restrictions.
- [ ] T092 [P] [US8] Write recovery UI tests in `src/components/restaurant/__tests__/DeliveryPlatformRecovery.test.tsx` for unresolved operation notices, reconnect, current-state review, disappeared authority and continued direct offline trading.
- [ ] T093 [US8] Extend `src/lib/pos/checkout-intent.ts` and `src/lib/pos/restaurant-queue.ts` with explicit unresolved platform command recovery. Preserve original request identity, endpoint, tenant, actor, branch and resource binding.
- [ ] T094 [US8] Integrate platform-specific current-authority replay checks in `src/lib/idempotency/server.ts`, `src/lib/pos/restaurant-bill.ts` and the platform settlement, return and void services.
- [ ] T095 [US8] Prevent platform command generation in `src/lib/pos/offline/local.ts`, `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/orders.ts`, `src/lib/pos/offline/snapshot.ts`, `src/components/pos/OfflineBills.tsx` and `src/components/restaurant/OfflineDelivery.tsx`.
- [ ] T096 [US8] Reject platform offline intake and authoritative execution in `src/lib/validation/schemas/offline-pos.ts`, `src/lib/pos/offline/intake.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/pos/offline/settlement.ts`, `src/lib/pos/offline/review.ts` and `src/lib/pos/offline/late.ts`.
- [ ] T097 [US8] Verify the established offline action and sync route behavior in `src/app/api/pos/offline/actions/route.ts` and `src/app/api/pos/offline/sync/route.ts`. Preserve ordinary sequencing, acknowledgement, review and financial protections.
- [ ] T098 [US8] Implement `src/components/restaurant/DeliveryPlatformRecovery.tsx` and surface the same online-required and recovery states in POS, Orders, manager correction and kitchen actions.

**Checkpoint**: Interrupted online operations recover their original outcome. Ordinary offline restaurant work continues independently.

## Phase 11 — Cross-cutting verification and release preparation

- [ ] T099 [P] Add cross-surface tenant, branch and privacy regression tests in `src/app/api/__tests__/delivery-platform-cross-surface-isolation.pglite.test.ts` covering order lists, direct URLs, search, duplicate responses, KDS, print, reports, exports, replay and activity.
- [ ] T100 [P] Add historical and ordinary-workflow regression tests in `src/app/api/__tests__/delivery-platform-compatibility.pglite.test.ts` for direct delivery, restaurant fees and dispatch, dine-in, takeaway, drive-through, split, eligible offline operation and existing protected attempts.
- [ ] T101 [P] Add service charge and delivery policy integration cases in `src/app/api/__tests__/delivery-platform-adjacent-policies.pglite.test.ts` against the actual station 019 and 020 integration head. Verify correct source discrimination and preserved ordinary policy.
- [ ] T102 [P] Add translation and refusal coverage in `src/lib/pos/__tests__/delivery-platform-refusals.test.ts` and verify all affected keys in `messages/ar/` and `messages/en/`.
- [ ] T103 [P] Add response-loss and transaction-boundary fault tests in `src/app/api/__tests__/delivery-platform-failures.pglite.test.ts` covering committed results, failed audit, partial posting, stock failure, unknown response, and correction rollback.
- [ ] T104 Complete eight viewport-language checks for settings, POS, Orders, kitchen, manager correction, reports and recovery. Record results in `specs/023-delivery-platforms-p1/verification.md`, including 44 × 44 px targets, local table scrolling and long-reference handling.
- [ ] T105 Verify all kitchen output modes and guest invoices at 58 mm and 80 mm in Arabic and English. Record output and privacy evidence in `specs/023-delivery-platforms-p1/verification.md`.
- [ ] T106 Run the isolated scripted service, calculator and correction matrices from SC-001, SC-003 and SC-005–SC-010. Record actual counts, accepted totals and discrepancies in `specs/023-delivery-platforms-p1/verification.md`.
- [ ] T107 Measure SC-004 under normal connected service, notification loss, response loss and late commits using the existing kitchen reconciliation controls. Record observations in `specs/023-delivery-platforms-p1/verification.md`.
- [ ] T108 Coordinate the ten-person cashier usability exercise for SC-002 using `specs/023-delivery-platforms-p1/spec.md`. Record participant count, success count and elapsed times without claiming synthetic tests satisfy the human target.
- [ ] T109 Review the final implementation against `docs/pospay/LOCK_ORDER.md`, `drizzle/0192_restaurant_delivery_platforms.sql` and `.specify/memory/constitution.md`. Confirm the assigned migration number, journal ordering, trigger implications and historical compatibility.
- [ ] T110 Run the authorized repository TypeScript, ESLint, migration-validation and Jest gates defined in `docs/pospay/PIPELINE.md`. Record actual results and any isolated reruns in `specs/023-delivery-platforms-p1/verification.md`.
- [ ] T111 Complete independent heavy review and debate under `docs/pospay/PIPELINE.md`. Record findings, fixes and verification evidence in `specs/023-delivery-platforms-p1/analyze.md`.
- [ ] T112 Reconcile final AC coverage and implementation boundaries in `specs/023-delivery-platforms-p1/spec.md`, `plan.md`, `tasks.md` and `analyze.md`. The lead prepares the station delivery and the PM coordinates migration numbering and merge.

## Dependencies and execution order

### Foundational dependency graph

| Work | Prerequisite |
|---|---|
| T001–T004 | Existing revised specification and plan |
| T005–T007 | Integration inventory and shared fixtures as applicable |
| T008–T013 | Applicable failing schema and contract tests, PM migration coordination |
| US1 | Foundational schema and scope helpers |
| US2 | US1 catalogue and authority contracts |
| US3 | US2 order source and existing pricing primitives |
| US4 | US2 identity and accepted order lines |
| US5 | US1 authority, US2 order identity, US3 bill calculations and US4 preparation |
| US6 | US3 financial calculation and US5 collection evidence |
| US7 | US5 original invoice model and US6 posting contracts |
| US8 | Shared command identity and all consequential mutation contracts |
| Final verification | Integrated stories, actual migration, adjacent-station compatibility |

### Parallel examples

| Story | Independent work after prerequisites |
|---|---|
| US1 | T014, T015, T016 and T017 use separate test files. |
| US2 | T024, T025, T026 and T027 establish different contract boundaries. |
| US3 | T034, T035 and T036 separate arithmetic, persistence and UI. |
| US4 | T041–T044 separate kitchen, dispatch, documents and presentation. |
| US5 | T049–T053 separate financial, exclusion, drawer, rollback and UI evidence. |
| US6 | T061–T065 separate accounting, aggregation, authorization, compatibility and UI. |
| US7 | T073–T078 separate cancellation, returns, void, stock, arithmetic and manager UI. |
| US8 | T088–T092 separate client eligibility, replay, online recovery and UI. |

T027, T054 and T079 extend the same concurrency suite sequentially.

Tasks modifying shared routes, `schema.ts`, permission hooks, financial services or translation namespaces must be integrated sequentially under the lead.

The `[P]` label expresses independent work eligibility. It does not imply independent merge readiness or authorization to bypass the established delivery pipeline.

## Implementation strategy

### Increment 1 — Configuration and order identity

Complete foundations, US1 and US2. Demonstrate role-controlled setup and duplicate-safe manual order entry.

### Increment 2 — Accepted bill and preparation

Complete US3 and US4. Demonstrate the correct restaurant amount, hidden commercial data and existing kitchen integrity.

### Increment 3 — Financial completion

Complete US5 and US6 together for financial readiness. Verify one gross entitlement, balanced GL where enabled and zero physical cash impact.

### Increment 4 — Reversals and recovery

Complete US7 and US8. Exercise financial reversals, stock disposition, interruption recovery and ordinary offline compatibility.

### Phase 1 release boundary

All eight stories and independent quality gates are required before Phase 1 release.

The smaller increments are implementation checkpoints. None independently authorizes production activation or a partial financial release.

## Acceptance criteria → test task matrix

Every referenced task below is a test or explicit verification task. Implementation-only tasks do not count as acceptance coverage.

| AC | Test or verification tasks |
|---|---|
| AC-001 | T017, T026, T100 |
| AC-002 | T014, T017 |
| AC-003 | T014, T015, T016 |
| AC-004 | T007, T014, T034 |
| AC-005 | T007, T014 |
| AC-006 | T014, T027, T035, T062 |
| AC-007 | T014, T024, T027, T049 |
| AC-008 | T014, T015 |
| AC-009 | T024, T026, T035 |
| AC-010 | T007, T024 |
| AC-011 | T024, T026, T101 |
| AC-012 | T024, T026, T099 |
| AC-013 | T024, T027, T091 |
| AC-014 | T024, T006 |
| AC-015 | T005, T024, T073, T075 |
| AC-016 | T015, T025, T050 |
| AC-017 | T015, T025, T041 |
| AC-018 | T005, T007, T025 |
| AC-019 | T026, T035, T090 |
| AC-020 | T025, T026, T091 |
| AC-021 | T035, T036 |
| AC-022 | T035, T036 |
| AC-023 | T034, T035, T036 |
| AC-024 | T034, T035 |
| AC-025 | T034, T035, T036 |
| AC-026 | T007, T035, T101 |
| AC-027 | T034, T035, T061 |
| AC-028 | T034, T035, T061 |
| AC-029 | T007, T035, T049 |
| AC-030 | T007, T035, T099 |
| AC-031 | T041, T043, T044 |
| AC-032 | T041, T043, T099 |
| AC-033 | T041, T054 |
| AC-034 | T041, T043, T073 |
| AC-035 | T041, T049, T052, T054 |
| AC-036 | T041, T044, T107 |
| AC-037 | T015, T041 |
| AC-038 | T042, T044 |
| AC-039 | T042, T100 |
| AC-040 | T042, T043 |
| AC-041 | T049, T051, T061 |
| AC-042 | T053, T062, T063, T099 |
| AC-043 | T049, T052 |
| AC-044 | T007, T050, T053 |
| AC-045 | T050, T100 |
| AC-046 | T015, T050, T053 |
| AC-047 | T052, T054, T090, T091, T103 |
| AC-048 | T049, T054 |
| AC-049 | T051, T064 |
| AC-050 | T049, T052 |
| AC-051 | T062, T065 |
| AC-052 | T062, T063 |
| AC-053 | T062, T064, T075 |
| AC-054 | T062, T074, T077 |
| AC-055 | T035, T062, T074 |
| AC-056 | T006, T063, T099 |
| AC-057 | T015, T016, T063, T065 |
| AC-058 | T049, T061 |
| AC-059 | T061, T062, T064 |
| AC-060 | T006, T052, T061 |
| AC-061 | T061, T074 |
| AC-062 | T062, T063 |
| AC-063 | T073, T079 |
| AC-064 | T073, T079 |
| AC-065 | T073, T075 |
| AC-066 | T051, T074, T077 |
| AC-067 | T074, T077 |
| AC-068 | T007, T074, T078 |
| AC-069 | T007, T074, T078 |
| AC-070 | T074, T077, T079 |
| AC-071 | T061, T075, T076 |
| AC-072 | T075, T079 |
| AC-073 | T074, T076 |
| AC-074 | T088, T089, T092 |
| AC-075 | T088, T089 |
| AC-076 | T089, T099 |
| AC-077 | T090, T091, T092, T103 |
| AC-078 | T088, T089, T100 |
| AC-079 | T006, T063, T091, T099 |
| AC-080 | T014, T052, T103 |
| AC-081 | T014, T017 |
| AC-082 | T014, T015, T017, T099 |
| AC-083 | T007, T024, T026, T105 |
| AC-084 | T024, T026, T106 |
| AC-085 | T005, T007, T025 |
| AC-086 | T035, T036 |
| AC-087 | T007, T034, T035 |
| AC-088 | T034, T106 |
| AC-089 | T034, T035, T061 |
| AC-090 | T034, T035, T049, T053 |
| AC-091 | T042, T043, T105 |
| AC-092 | T043, T053, T105 |
| AC-093 | T043, T105 |
| AC-094 | T007, T049, T050, T053 |
| AC-095 | T049, T050, T054, T089 |
| AC-096 | T049, T050, T051 |
| AC-097 | T052, T103 |
| AC-098 | T062, T063, T065 |
| AC-099 | T051, T064, T099 |
| AC-100 | T061, T062, T074, T077 |
| AC-101 | T073, T079 |
| AC-102 | T015, T074, T075, T078 |
| AC-103 | T034, T077, T106 |
| AC-104 | T007, T076, T078 |
| AC-105 | T074, T075, T079 |
| AC-106 | T073, T074, T075, T091, T103 |
| AC-107 | T090, T091, T092, T103 |
| AC-108 | T090, T091, T099 |
| AC-109 | T015, T016, T053, T065, T092 |
| AC-110 | T044, T065, T102, T104, T105 |

## Success criteria verification

| Criterion | Verification tasks | Minimum evidence |
|---|---|---|
| SC-001 | T024, T026, T106 | 60 classified orders |
| SC-002 | T108 | 9 of 10 cashiers within 60 seconds |
| SC-003 | T027, T054, T079, T091, T106 | 30 duplicate and retry scenarios |
| SC-004 | T041, T107 | 2/20/60-second kitchen targets |
| SC-005 | T034, T035, T061, T077, T106 | 40 exact financial examples |
| SC-006 | T051, T106 | 20 settlements and returns |
| SC-007 | T062, T063, T064, T106 | Document-by-document reconciliation |
| SC-008 | T006, T015, T063, T099 | Two tenants and restricted branches |
| SC-009 | T073–T079, T106 | 20 correction scenarios |
| SC-010 | T088–T092, T103, T106 | Failures before and after consequential commands |
| SC-011 | T102, T104, T105 | Eight screen combinations and two print widths |
| SC-012 | T100, T101 | Existing restaurant and offline regression suites |

## Task summary

| Group | Tasks | Count |
|---|---|---:|
| Setup | T001–T004 | 4 |
| Foundation | T005–T013 | 9 |
| US1 | T014–T023 | 10 |
| US2 | T024–T033 | 10 |
| US3 | T034–T040 | 7 |
| US4 | T041–T048 | 8 |
| US5 | T049–T060 | 12 |
| US6 | T061–T072 | 12 |
| US7 | T073–T087 | 15 |
| US8 | T088–T098 | 11 |
| Cross-cutting verification | T099–T112 | 14 |
| **Total** | **T001–T112** | **112** |

**Acceptance coverage**: 110 of 110 acceptance criteria have at least one proposed test or verification task.

**Execution status** (2026-12-26): Slice 1 (`T004`–`T011`, `T013`) is implemented and pending the repository gates and the shared review. `T012` and every task from Phase 3 on remain unexecuted, and so does every verification and quality-gate task of Phase 11.

