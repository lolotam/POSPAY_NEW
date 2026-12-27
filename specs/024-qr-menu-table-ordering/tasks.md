# Tasks — QR menu and table ordering

**Station** 5.9  
**Specification** `specs/024-qr-menu-table-ordering/spec.md`  
**Plan** `specs/024-qr-menu-table-ordering/plan.md`  
**Tier** Heavy  
**Migration** Pending PM allocation. `NNNN` below is a placeholder only.

## Execution rules

- Write the relevant failing tests before implementation.
- Use two-tenant PGlite fixtures for persistence behavior.
- Use local throwaway PostgreSQL only for genuine concurrency proofs.
- Preserve existing payment, kitchen, split, inventory, accounting and offline authority.
- Keep all QR-specific business operations online.
- `[P]` means the task may proceed independently of other marked tasks in that phase after its prerequisites are satisfied.
- The lead coordinates implementation, gates and commits.
- The PM assigns the migration number and controls merge order.
- No public activation before mandatory isolation, admission and review acceptance criteria pass.

## Phase 1 — Setup and integration boundaries

**Goal** — Establish the actual implementation baseline and confirm independently developed dependencies.

- [x] T001 Review `specs/024-qr-menu-table-ordering/spec.md`, `specs/024-qr-menu-table-ordering/plan.md`, `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` against the current implementation head.
- [x] T002 [P] Compare `specs/019-service-charge/plan.md`, `specs/020-delivery-zones-hours/plan.md` and `src/lib/pos/restaurant-bill.ts`. Record integrated service and payment-protection interfaces in `specs/024-qr-menu-table-ordering/plan.md`.
- [x] T003 [P] Inspect `docs/pospay/LOCK_ORDER.md`, `src/lib/pos/open-table-bills.ts`, `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/offline/orders.ts` and `src/app/api/pos/payment-attempts/route.ts`. Document the complete proposed transaction order before approval implementation.
- [ ] T004 [P] Inspect `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, the relevant `core.md` and `rendering.md` sections and applicable `node_modules/next/dist/docs/` guides before UI implementation.
- [ ] T005 Confirm PM allocation for `drizzle/NNNN_qr_menu_table_ordering.sql` and the matching `drizzle/meta/_journal.json` position before generating migration artifacts.

**[T001–T003 evidence](integration-boundaries.md)** — Reviewed at `7910d5f23`. The proposed order is in [the plan](plan.md#9-transaction-design-and-lock-order). T004 and T005 remain open. No migration has been allocated to QR.

## Phase 2 — Foundational persistence, authority and public protection

**Goal** — Make every later story operate through restricted tenant contexts and shared mandatory controls.

### Tests

- [ ] T006 [P] Create the two-tenant, two-branch fixture in `src/lib/db/test-support/restaurant-qr-fixture.ts` using `src/lib/db/test-support/restaurant-fixture.ts`.
- [ ] T007 [P] Write schema, migration replay, rollback, composite ownership, RLS and storage-accounting tests in `src/lib/db/__tests__/qr-ordering-migration.pglite.test.ts`.
- [ ] T008 [P] Write public tenant bootstrap and restricted branch-context tests in `src/lib/db/__tests__/qr-public-context.pglite.test.ts`.
- [ ] T009 [P] Write effective permission, custom-role, module, membership, revocation and unavailable-resolution tests in `src/app/api/__tests__/qr-permissions.pglite.test.ts`.
- [ ] T010 [P] Write fail-closed identity, stale-map, missing-map, late-response and scope-change tests in `src/hooks/__tests__/useQrPermissions.test.tsx`.
- [ ] T011 [P] Write atomic budget, unavailable-protection, unknown-network, retry and guest-isolation tests in `src/lib/restaurant-qr/__tests__/admission.pglite.test.ts`.
- [ ] T012 [P] Write public validation, strict field allow-list, note, body and monetary evidence tests in `src/lib/validation/schemas/__tests__/restaurant-qr.test.ts`.
- [ ] T013 [P] Write concurrent allowance and outstanding-capacity tests in `src/lib/restaurant-qr/__tests__/admission.pg.test.ts`.

### Implementation

- [ ] T014 Define the tenant-owned QR entities, constraints, composite parent relationships and indexes from plan sections 5.2–5.4 in `src/lib/db/schema.ts`.
- [ ] T015 Implement `drizzle/NNNN_qr_menu_table_ordering.sql`, `drizzle/meta/_journal.json` and the corresponding snapshot with forced RLS, restrictive branch policies and applicable storage triggers.
- [ ] T016 Update migration fixture support in `src/lib/db/test-support/replay-migrations.ts` and `src/lib/db/test-support/replay-pglite.ts`. Update `src/lib/db/recount-storage.ts` and `src/lib/billing/delete-tenant.ts`.
- [ ] T017 Implement restricted QR public context in `src/lib/db/tenant-context.ts` and `src/lib/restaurant-qr/public-context.ts`. Preserve staff and existing explicit system transaction behavior.
- [ ] T018 Implement public reference lifecycle and independent guest ownership in `src/lib/restaurant-qr/references.ts` and `src/lib/restaurant-qr/guest.ts`.
- [ ] T019 Register `manageQrOrdering` and `reviewQrOrders` in `src/lib/auth/roles.ts` and `src/lib/auth/require-fresh-permission.ts`.
- [ ] T020 Integrate effective grants, overrides, role reset and custom-role behavior in `src/lib/auth/permission-cache.ts`, `src/app/api/role-permissions/effective/route.ts`, `src/app/api/role-permissions/route.ts` and `src/lib/validation/schemas/role-permissions.ts`.
- [ ] T021 Implement current branch, membership, order-type and fresh permission checks in `src/lib/restaurant-qr/authority.ts`.
- [ ] T022 Implement `src/hooks/useQrPermissions.ts` using `src/hooks/useEffectivePermissions.ts` and `src/hooks/usePermission.ts`. Close protected reads and actions for stale, loading or unresolved state.
- [ ] T023 Add permission administration labels and controls to `src/app/c/[slug]/settings/role-permissions/page.tsx`, `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T024 Implement distributed mandatory QR admission in `src/lib/restaurant-qr/admission.ts` using the trusted address contract in `src/lib/http/client-ip.ts`. Preserve unrelated public-read behavior.
- [ ] T025 Implement strict runtime schemas and public refusal mapping in `src/lib/validation/schemas/restaurant-qr.ts` and `src/lib/restaurant-qr/refusals.ts`.
- [ ] T026 Implement scoped operation evidence, replay authorization and deferred successful transition recording in `src/lib/restaurant-qr/requests.ts` and `src/lib/restaurant-qr/activity.ts`.

**Checkpoint** — Two-tenant isolation, guest ownership, permission state, bounded inputs and distributed admission have independently executable tests.

## Phase 3 — US1 Publish the menu and administer table QR codes

**Priority** P1.

**Independent test** — Publish two branch menus, print references, rotate one, pause ordering and verify unauthorized administration remains unavailable.

### Tests

- [ ] T027 [P] [US1] Write publication eligibility, default-disabled, branch selection, printing, rotation, revocation and audit tests in `src/app/api/__tests__/qr-publication.pglite.test.ts`.
- [ ] T028 [P] [US1] Write company-scope, physical-table reassignment, rename and existing bill preservation tests in `src/app/api/__tests__/qr-table-binding.pglite.test.ts`.
- [ ] T029 [P] [US1] Write publication and printable placement UI tests in `src/components/restaurant/__tests__/QrPublication.test.tsx`.

### Implementation

- [ ] T030 [US1] Implement branch settings and explicit selection in `src/lib/restaurant-qr/publication.ts` and `src/app/api/restaurant-qr/publication/route.ts`.
- [ ] T031 [US1] Implement physical binding, issue, print, revoke and replace in `src/app/api/restaurant-qr/tables/[tableId]/route.ts` and `src/app/api/restaurant-qr/tables/[tableId]/code/route.ts`.
- [ ] T032 [US1] Integrate lifecycle invalidation with `src/app/api/restaurant-tables/[id]/route.ts`, `src/app/api/restaurant-tables/merge/route.ts` and `src/app/api/restaurant-tables/merge/[id]/route.ts`.
- [ ] T033 [US1] Implement `src/components/restaurant/QrPublication.tsx` and administrative controls in `src/app/c/[slug]/restaurant/tables/page.tsx`.
- [ ] T034 [US1] Add Arabic and English publication, placement and revoked-state text to `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint** — The restaurant controls what is public and which physical table each printable reference represents.

## Phase 4 — US2 Browse and request food

**Priority** P1.

**Independent test** — Scan an open table, select modified food, submit it anonymously and recover the private request from the same browser.

### Tests

- [ ] T035 [P] [US2] Write public menu visibility, unavailable products, hidden internal fields, active selections and anonymous access tests in `src/app/api/__tests__/qr-menu.pglite.test.ts`.
- [ ] T036 [P] [US2] Write required modifiers, omitted groups, duplicates, maximums, exact modifier pricing and quantity tests in `src/lib/restaurant-qr/__tests__/menu-selection.pglite.test.ts`.
- [ ] T037 [P] [US2] Write tenant-local selling-window, overnight and boundary tests in `src/lib/utils/__tests__/menu-availability.test.ts`.
- [ ] T038 [P] [US2] Write direct open-table submission, copied-reference submission, closed-table refusal, pending-only behavior and retry tests in `src/app/api/__tests__/qr-submission.pglite.test.ts`.
- [ ] T039 [P] [US2] Write Arabic/English menu, draft editing, allergen, note and quotation display tests in `src/app/qr/__tests__/QrMenu.test.tsx`.

### Implementation

- [ ] T040 [US2] Implement tenant-local availability in `src/lib/utils/menu-availability.ts` with deterministic time inputs and overnight-window support.
- [ ] T041 [US2] Implement approved public projections and complete modifier eligibility in `src/lib/restaurant-qr/menu.ts` and the shared selection logic in `src/lib/pos/profile-rules.ts`.
- [ ] T042 [US2] Extract shared pre-order calculation inputs from `src/lib/pos/restaurant-bill.ts` and implement `src/lib/restaurant-qr/quotation.ts`.
- [ ] T043 [US2] Implement the anonymous menu and quotation endpoints in `src/app/api/public/qr/menu/route.ts` and `src/app/api/public/qr/quote/route.ts`.
- [ ] T044 [US2] Implement immutable request and line creation, operation recovery and capacity enforcement in `src/lib/restaurant-qr/requests.ts` and `src/app/api/public/qr/requests/route.ts`.
- [ ] T045 [US2] Implement `src/app/qr/page.tsx`, `src/app/qr/QrMenu.tsx` and `src/app/qr/QrCart.tsx` without login or seating-code inputs.
- [ ] T046 [US2] Integrate public routing and cache exclusions in `src/middleware.ts` and `public/sw.js`. Add translated guest menu and quotation content to `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint** — An anonymous guest can create one pending request for an eligible open table. No restaurant order, kitchen dispatch or payment occurs.

## Phase 5 — US3 Review requests and protect the running bill

**Priority** P1.

**Independent test** — Open an eligible table, refuse one request, approve another, append to the shared bill and exercise simultaneous decisions.

### Tests

- [ ] T047 [P] [US3] Write opening, extension, closure, empty-table, reservation, group and four-hour expiry tests in `src/app/api/__tests__/qr-openings.pglite.test.ts`.
- [ ] T048 [P] [US3] Write authorized inbox, waiter, cashier, manager, owner, chef, branch, order-type, quota and refusal-reason tests in `src/app/api/__tests__/qr-review.pglite.test.ts`.
- [ ] T049 [P] [US3] Write first-order creation, assigned server, existing bill append, split, protected payment, closed bill, version and shift tests in `src/app/api/__tests__/qr-acceptance.pglite.test.ts`.
- [ ] T050 [P] [US3] Write approval, refusal, closure, staff creation, table claim and concurrent first-order races in `src/app/api/__tests__/qr-acceptance.pg.test.ts`.
- [ ] T051 [P] [US3] Write branch-scoped inbox, permission refresh, refusal and approval-control UI tests in `src/components/restaurant/__tests__/QrReviewInbox.test.tsx`.

### Implementation

- [ ] T052 [US3] Implement ordering-period creation, extension, expiry and closure in `src/lib/restaurant-qr/openings.ts` and `src/app/api/restaurant-qr/tables/[tableId]/opening/route.ts`.
- [ ] T053 [US3] Add the ordered table coordination boundary in `src/lib/restaurant-qr/openings.ts` and integrate compatible branch locking through `src/lib/pos/open-table-bills.ts`.
- [ ] T054 [US3] Implement scoped request listing and current review evidence in `src/app/api/restaurant-qr/requests/route.ts` and `src/app/api/restaurant-qr/requests/[id]/route.ts`.
- [ ] T055 [US3] Implement protected decision transitions and reason validation in `src/lib/restaurant-qr/decisions.ts` and `src/app/api/restaurant-qr/requests/[id]/reject/route.ts`.
- [ ] T056 [US3] Extract reusable branch-bound order creation and append operations from `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/items/route.ts` and `src/lib/pos/restaurant-bill.ts`.
- [ ] T057 [US3] Implement authorization, lock ordering, current quote revalidation, table ownership, commercial guards and first-order conflict handling in `src/lib/restaurant-qr/acceptance.ts`.
- [ ] T058 [US3] Implement `src/hooks/useQrInbox.ts`, `src/components/restaurant/QrReviewInbox.tsx`, `src/components/restaurant/QrReviewDetails.tsx` and `src/components/restaurant/QrTableActions.tsx`.
- [ ] T059 [US3] Integrate shared review controls into `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/tables/page.tsx`.

**Checkpoint** — Opening and refusal work independently. Approval remains unavailable for public release until the atomic kitchen integration in US4 is complete.

## Phase 6 — US4 Send approved food to the correct kitchen

**Priority** P1.

**Independent test** — Approve one drink on a bill already containing sent meals and a held dessert. Inspect the new batch, subsequent sends and settlement.

### Tests

- [ ] T060 [P] [US4] Write selected-portion, prior sent quantities, unrelated held lines, duplicate submission and atomic rollback tests in `src/lib/pos/__tests__/qr-kitchen.pglite.test.ts`.
- [ ] T061 [P] [US4] Write KDS eligibility, output modes, reprint, notification recovery, private progress and departure tests in `src/app/api/__tests__/qr-kitchen-output.pglite.test.ts`.
- [ ] T062 [P] [US4] Write preparation document, plain-text note, origin and excluded financial-field tests in `src/lib/print/__tests__/qr-kitchen-ticket.test.ts`.
- [ ] T063 [P] [US4] Write mixed preparation, withdrawn quantities and per-guest status aggregation tests in `src/lib/restaurant-qr/__tests__/status.pglite.test.ts`.

### Implementation

- [ ] T064 [US4] Extract a selected-portion kitchen submission operation in `src/lib/pos/restaurant-kitchen.ts` while retaining ordinary `submitHeld` semantics.
- [ ] T065 [US4] Complete the single-transaction approval operation in `src/lib/restaurant-qr/acceptance.ts` and expose `src/app/api/restaurant-qr/requests/[id]/accept/route.ts`.
- [ ] T066 [US4] Persist approved line and batch provenance and flush committed branch-scoped effects using `src/lib/effects/scope.ts` and `src/lib/websocket/broadcast.ts`.
- [ ] T067 [US4] Integrate QR origin and safe preparation content with `src/lib/print/documents.ts`, `src/app/api/kitchen-orders/[id]/print/route.ts` and `src/hooks/useKitchenTicket.ts`.
- [ ] T068 [US4] Preserve automatic-print and recovery behavior in `src/hooks/useKitchenAutoPrint.ts`, `src/lib/print/device-print-state.ts` and `src/components/restaurant/KitchenPrintActions.tsx`.
- [ ] T069 [US4] Implement owned progress projection in `src/lib/restaurant-qr/status.ts`, `src/app/api/public/qr/requests/[reference]/route.ts` and `src/app/qr/QrRequestStatus.tsx`.

**Checkpoint** — One committed approval creates exactly one eligible preparation batch and one corresponding commercial addition.

## Phase 7 — US5 Preserve pricing, checkout and accounting

**Priority** P1.

**Independent test** — Compare equivalent QR and ordinary restaurant bills under configured discount, service, tax, split, collection and posting scenarios.

### Tests

- [ ] T070 [P] [US5] Write price increases, decreases, charge changes, immutable accepted prices, private quotes and original-deadline tests in `src/app/api/__tests__/qr-quotation.pglite.test.ts`.
- [ ] T071 [P] [US5] Write exact KWD, GCC precision, half-up rounding, exemptions, zero-value bills and station 5.2 service-removal tests in `src/app/api/__tests__/qr-exact-money.pglite.test.ts`.
- [ ] T072 [P] [US5] Write collection authority, cash shifts, change, split residuals and protected attempt tests in `src/app/api/__tests__/qr-checkout.pglite.test.ts`.
- [ ] T073 [P] [US5] Write commercial parity, automatic posting on/off, inventory, tender, retry, receipt and reprint tests in `src/app/api/__tests__/qr-commercial-parity.pglite.test.ts`.
- [ ] T074 [P] [US5] Write genuine approval races against shift closure, split creation, protected payment and settlement in `src/app/api/__tests__/qr-payment-locks.pg.test.ts`.

### Implementation

- [ ] T075 [US5] Implement quotation revisions, component increase detection and explicit guest confirmation in `src/lib/restaurant-qr/quotation.ts` and `src/app/api/public/qr/requests/[reference]/confirm/route.ts`.
- [ ] T076 [US5] Preserve original and accepted monetary evidence through `src/lib/restaurant-qr/acceptance.ts` and `src/lib/pos/restaurant-bill.ts`.
- [ ] T077 [US5] Integrate the actual station 5.2 policy, removal and historical pricing functions with `src/lib/restaurant-qr/quotation.ts` and `src/lib/pos/restaurant-bill.ts`.
- [ ] T078 [US5] Establish reliable protected-attempt association and compatible locking in `src/lib/pos/payment-attempts.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/pos/terminal-attempt-core.ts` and `src/app/api/pos/payment-attempts/route.ts`. Reuse the station 5.2 association from migration 0185 and verify the accepted order version under lock.
- [ ] T079 [US5] Integrate approval protection with `src/lib/pos/restaurant-bill-split.ts`, `src/lib/pos/split-terminal.ts`, `src/app/api/restaurant-orders/[id]/split/route.ts` and `src/app/api/sales/route.ts` without creating a QR settlement path.
- [ ] T080 [US5] Preserve staff-only collection and confirmed receipt presentation in `src/lib/pos/collect-payment-policy.ts`, `src/components/restaurant/OrderSettleDialog.tsx` and `src/components/restaurant/OrderReceipt.tsx`.
- [ ] T081 [US5] Implement localized reconfirmation, increased amount and accepted amount presentation in `src/app/qr/QrRequestStatus.tsx`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint** — Approved QR items reconcile through existing restaurant checkout and accounting with no independent financial policy.

## Phase 8 — US6 Correct mistakes and close ordering periods

**Priority** P1.

**Independent test** — Withdraw a pending request, correct sent food, return settled merchandise and start another party on the same printed QR.

### Tests

- [ ] T082 [P] [US6] Write owned withdrawal, accepted refusal, terminal replay, closure, reassignment and turnover tests in `src/app/api/__tests__/qr-withdrawal.pglite.test.ts`.
- [ ] T083 [P] [US6] Write sent-line correction, recorded reasons, kitchen retraction and shift-summary tests in `src/app/api/__tests__/qr-corrections.pglite.test.ts`.
- [ ] T084 [P] [US6] Write paid-order recovery, proportional service return, original tender cap, split boundary, missing historical posting and void tests in `src/app/api/__tests__/qr-returns.pglite.test.ts`.
- [ ] T085 [P] [US6] Write simultaneous withdrawal, acceptance and table-turnover races in `src/app/api/__tests__/qr-withdrawal.pg.test.ts`.

### Implementation

- [ ] T086 [US6] Implement owned unresolved withdrawal in `src/lib/restaurant-qr/decisions.ts` and `src/app/api/public/qr/requests/[reference]/withdraw/route.ts`.
- [ ] T087 [US6] Integrate period invalidation with `releaseTable` in `src/lib/pos/restaurant-bill.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and authorized reassignment paths.
- [ ] T088 [US6] Preserve correction references through `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`, `src/lib/pos/restaurant-kitchen.ts` and `src/lib/pos/restaurant-void-summary.ts`.
- [ ] T089 [US6] Preserve historical QR provenance through existing `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts` and `src/lib/pos/restaurant-bill-void-split.ts` flows.
- [ ] T090 [US6] Add guest withdrawal, accepted-item guidance and table-turnover states to `src/app/qr/QrRequestStatus.tsx` and `src/components/restaurant/QrTableActions.tsx`.

**Checkpoint** — Guest authority ends on approval. Existing correction and financial reversal rights remain intact.

## Phase 9 — US7 Contain public abuse and isolate every restaurant

**Priority** P1.

**Independent test** — Exercise all supported guest, branch, tenant, lifecycle, rate and authorization boundaries using synthetic fixtures.

The foundational admission and isolation controls are prerequisites for earlier stories. This phase completes integrated verification and hardening.

### Tests

- [ ] T091 [P] [US7] Write public reference, revoked period, foreign product, modifier, guest-history and resource non-disclosure tests in `src/app/api/__tests__/qr-public-isolation.pglite.test.ts`.
- [ ] T092 [P] [US7] Write authenticated branch, current permission, replay, export and notification isolation tests in `src/app/api/__tests__/qr-staff-isolation.pglite.test.ts`.
- [ ] T093 [P] [US7] Write all documented budget boundaries, retry intervals, shared Wi-Fi, unavailable limiter and capacity recovery tests in `src/app/api/__tests__/qr-rate-limits.pglite.test.ts`.
- [ ] T094 [P] [US7] Write public-shell routing, safe cache, referrer, response projection, same-origin and offline-shell exclusion tests in `src/__tests__/qr-public-boundary.test.ts`.
- [ ] T095 [P] [US7] Write bounded payload, unsupported commercial field, safe note display and log-redaction tests in `src/lib/restaurant-qr/__tests__/public-input.test.ts`.

### Implementation

- [ ] T096 [US7] Complete guest lifecycle isolation and generic public refusal behavior in `src/lib/restaurant-qr/public-context.ts`, `src/lib/restaurant-qr/guest.ts` and `src/lib/restaurant-qr/refusals.ts`.
- [ ] T097 [US7] Complete concurrent multidimensional protection and distinct-operation recovery in `src/lib/restaurant-qr/admission.ts` and `src/lib/restaurant-qr/requests.ts`.
- [ ] T098 [US7] Enforce public response projection, transport controls and personalized cache exclusions in `src/app/api/public/qr/`, `src/middleware.ts` and `public/sw.js`.
- [ ] T099 [US7] Complete branch-scoped notification and credential-redaction integration in `src/lib/restaurant-qr/activity.ts`, `src/lib/websocket/broadcast.ts` and `src/lib/ai/error-logger.ts`.

**Checkpoint** — Anonymous commercial requests remain bounded and isolated without introducing an eligibility code or exposing authenticated restaurant infrastructure.

## Phase 10 — US8 Recover from connectivity loss

**Priority** P1.

**Independent test** — Disconnect and reconnect guest and employee devices before and after successful submission, approval and existing offline register actions.

### Tests

- [ ] T100 [P] [US8] Write guest draft, explicit retry, uncertain outcomes, lost approval responses and no automatic submission tests in `src/app/qr/__tests__/QrConnectivity.test.tsx`.
- [ ] T101 [P] [US8] Write original ten-minute deadline, confirmation-required expiry, paused requests and exactly-once expiry evidence tests in `src/app/api/__tests__/qr-expiry.pglite.test.ts`.
- [ ] T102 [P] [US8] Write offline queue exclusion, eligible confirmed snapshot, conflicting edits, protected payment and handoff recovery tests in `src/app/api/__tests__/qr-offline.pglite.test.ts`.
- [ ] T103 [P] [US8] Write approval waiting past the deadline and reconnect conflict races in `src/app/api/__tests__/qr-expiry.pg.test.ts`.

### Implementation

- [ ] T104 [US8] Implement non-automatic guest recovery and explicit idempotent retry in `src/app/qr/QrCart.tsx` and `src/app/qr/QrRequestStatus.tsx`.
- [ ] T105 [US8] Enforce online-only QR commands in `src/hooks/useQrInbox.ts`, `src/components/restaurant/QrReviewInbox.tsx` and `src/lib/restaurant-qr/authority.ts`.
- [ ] T106 [US8] Implement authoritative expiry decisions and bounded conditional expiry materialization in `src/lib/restaurant-qr/requests.ts` and `src/lib/restaurant-qr/openings.ts`.
- [ ] T107 [US8] Verify and adapt eligible confirmed restaurant snapshots in `src/lib/pos/offline/snapshot.ts`, `src/lib/pos/offline/prepare.ts` and `src/lib/pos/offline/queue.ts` without adding QR commands.
- [ ] T108 [US8] Preserve version conflict, unresolved evidence, protected payment and kitchen handoff behavior in `src/lib/pos/offline/orders.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/pos/offline/sync.ts` and `src/lib/pos/offline/review.ts`.

**Checkpoint** — Disconnecting cannot create an unapproved offline QR order, duplicate preparation or silently replace an accepted server bill.

## Phase 11 — US9 Reconcile QR activity

**Priority** P2.

**Independent test** — Reconcile ten requests, trace a corrected accepted order and verify sales reports exclude all unsettled requests.

### Tests

- [ ] T109 [P] [US9] Write request count, original evidence, corrected amount, expiry, rollback and operational-versus-financial reporting tests in `src/app/api/__tests__/qr-activity.pglite.test.ts`.
- [ ] T110 [P] [US9] Write branch-restricted activity, export, date formatting and redaction tests in `src/app/api/__tests__/qr-activity-export.pglite.test.ts`.

### Implementation

- [ ] T111 [US9] Complete immutable transition evidence, correction links and branch-local reconciliation in `src/lib/restaurant-qr/activity.ts`.
- [ ] T112 [US9] Implement `src/app/api/restaurant-qr/activity/route.ts` and `src/app/api/restaurant-qr/activity/export/route.ts` with fresh authorization and identical scope filtering.
- [ ] T113 [US9] Implement `src/components/restaurant/QrActivity.tsx` and integrate authorized views into `src/app/c/[slug]/activity-log/page.tsx`.
- [ ] T114 [US9] Add localized request status, operational reason and export labels in `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint** — Every accepted, rejected, withdrawn and expired request is reconcilable without creating a parallel sales report.

## Phase 12 — Cross-cutting verification and delivery

### Tests and evidence

- [ ] T115 [P] Write bilingual direction, accessible status and responsive component tests in `src/app/qr/__tests__/QrAccessibility.test.tsx` and `src/components/restaurant/__tests__/QrStaffAccessibility.test.tsx`.
- [ ] T116 [P] Prepare and execute the SC-001 through SC-003 usability, 100-session load and kitchen visibility measurements. Record the reference environment and results in `specs/024-qr-menu-table-ordering/verification.md`.
- [ ] T117 [P] Execute the 60-bill financial parity and 20-case reversal matrices using `src/app/api/__tests__/qr-commercial-parity.pglite.test.ts` and `src/app/api/__tests__/qr-returns.pglite.test.ts`.
- [ ] T118 [P] Execute the 30-case duplicate and concurrency matrix and 20-case mixed kitchen matrix using `src/app/api/__tests__/qr-acceptance.pg.test.ts`, `src/app/api/__tests__/qr-payment-locks.pg.test.ts` and `src/lib/pos/__tests__/qr-kitchen.pglite.test.ts`.
- [ ] T119 [P] Execute the 20-case disconnection and synchronization matrix in `src/app/api/__tests__/qr-offline.pglite.test.ts`. Record the authoritative outcomes in `specs/024-qr-menu-table-ordering/verification.md`.
- [ ] T120 [P] Verify eight viewport-language combinations for every changed screen under `src/app/qr/`, `src/app/c/[slug]/pos/` and `src/app/c/[slug]/restaurant/`. Record evidence in `specs/024-qr-menu-table-ordering/verification.md`.
- [ ] T121 Audit the final authorization, public data projection, admission, tenant scope, transition evidence and credential handling across `src/lib/restaurant-qr/`, `src/app/api/public/qr/` and `src/app/api/restaurant-qr/`.
- [ ] T122 Document the implemented resource order and transaction paths in `docs/pospay/LOCK_ORDER.md` and the applicable lock-order comment in `src/lib/validation/tenant-references.ts`.
- [ ] T123 Verify schema parity, tenant deletion, storage accounting, journal ordering and migration rollback in `src/lib/db/__tests__/qr-ordering-migration.pglite.test.ts` and `drizzle/meta/_journal.json`.
- [ ] T124 Complete the existing restaurant, kitchen, payment, split, return, print and offline regression suites under `src/app/api/__tests__/`, `src/lib/pos/__tests__/` and `src/lib/print/__tests__/`.
- [ ] T125 Run the four implementation gates defined in `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Record actual outcomes against the final implementation revision.
- [ ] T126 Complete independent heavy-tier read-only review, debate, findings disposition and required bot review under `docs/pospay/PIPELINE.md`. Update `specs/024-qr-menu-table-ordering/analyze.md` with the final implementation findings.
- [ ] T127 Prepare the coordinator-owned PR description, migration disclosure, dependency evidence and PM merge handoff using `specs/024-qr-menu-table-ordering/verification.md`.

## Acceptance criterion to test task matrix

Every row identifies a test or verification task. Implementation tasks are deliberately excluded from this matrix.

| AC | Test task(s) |
|---|---|
| AC-001 | T027 |
| AC-002 | T027, T029 |
| AC-003 | T027, T035 |
| AC-004 | T009, T027 |
| AC-005 | T028 |
| AC-006 | T027, T028, T091 |
| AC-007 | T027, T101 |
| AC-008 | T027 |
| AC-009 | T035, T039 |
| AC-010 | T038, T047 |
| AC-011 | T038, T039 |
| AC-012 | T038, T048 |
| AC-013 | T036, T039, T071 |
| AC-014 | T012, T036 |
| AC-015 | T035, T039 |
| AC-016 | T035, T037 |
| AC-017 | T038, T039, T048 |
| AC-018 | T038, T100 |
| AC-019 | T012, T036 |
| AC-020 | T048, T051 |
| AC-021 | T049, T050 |
| AC-022 | T049 |
| AC-023 | T049, T050 |
| AC-024 | T050, T060, T118 |
| AC-025 | T048, T109 |
| AC-026 | T009, T048 |
| AC-027 | T048, T049 |
| AC-028 | T049, T050 |
| AC-029 | T049, T072, T074 |
| AC-030 | T049, T084 |
| AC-031 | T047 |
| AC-032 | T049, T074 |
| AC-033 | T038, T060 |
| AC-034 | T060, T062 |
| AC-035 | T060, T118 |
| AC-036 | T060, T109 |
| AC-037 | T061, T062 |
| AC-038 | T061, T063 |
| AC-039 | T009, T061 |
| AC-040 | T061, T062 |
| AC-041 | T063, T091 |
| AC-042 | T036, T071 |
| AC-043 | T070 |
| AC-044 | T070, T073 |
| AC-045 | T012, T070 |
| AC-046 | T071, T073 |
| AC-047 | T071, T073 |
| AC-048 | T071 |
| AC-049 | T009, T072 |
| AC-050 | T072, T073 |
| AC-051 | T072 |
| AC-052 | T072 |
| AC-053 | T073, T117 |
| AC-054 | T073, T117 |
| AC-055 | T073, T109 |
| AC-056 | T012, T095 |
| AC-057 | T082 |
| AC-058 | T085 |
| AC-059 | T082 |
| AC-060 | T083 |
| AC-061 | T083 |
| AC-062 | T084, T117 |
| AC-063 | T084 |
| AC-064 | T084 |
| AC-065 | T082, T085, T091 |
| AC-066 | T074, T084 |
| AC-067 | T047, T082, T101 |
| AC-068 | T008, T091 |
| AC-069 | T007, T008, T091 |
| AC-070 | T082, T091 |
| AC-071 | T009, T092, T110 |
| AC-072 | T009, T010, T092 |
| AC-073 | T011, T093 |
| AC-074 | T013, T093 |
| AC-075 | T011, T093 |
| AC-076 | T093, T116 |
| AC-077 | T012, T062, T095 |
| AC-078 | T038, T093 |
| AC-079 | T100 |
| AC-080 | T038, T100 |
| AC-081 | T100, T102 |
| AC-082 | T101, T103 |
| AC-083 | T102 |
| AC-084 | T102, T103, T119 |
| AC-085 | T102, T119 |
| AC-086 | T109 |
| AC-087 | T083, T109 |
| AC-088 | T073, T109 |
| AC-089 | T092, T110 |
| AC-090 | T027, T109 |
| AC-091 | T028, T082 |
| AC-092 | T035, T036 |
| AC-093 | T037 |
| AC-094 | T039, T070 |
| AC-095 | T047 |
| AC-096 | T047, T101 |
| AC-097 | T009, T048, T049 |
| AC-098 | T050 |
| AC-099 | T012, T048 |
| AC-100 | T063 |
| AC-101 | T060, T061, T118 |
| AC-102 | T070, T101 |
| AC-103 | T070 |
| AC-104 | T070, T071, T091 |
| AC-105 | T072, T073 |
| AC-106 | T073, T117 |
| AC-107 | T071, T073 |
| AC-108 | T084, T117 |
| AC-109 | T028, T047, T082, T091 |
| AC-110 | T008, T091 |
| AC-111 | T061, T062, T092, T094, T095 |
| AC-112 | T012, T095 |
| AC-113 | T011, T013, T093 |
| AC-114 | T009, T010, T011, T093 |
| AC-115 | T050, T100 |
| AC-116 | T101, T103 |
| AC-117 | T109 |
| AC-118 | T115, T120 |
| AC-119 | T009, T010, T051 |
| AC-120 | T027, T048, T101 |

## Success criterion to verification task matrix

| Criterion | Tasks | Required evidence |
|---|---|---|
| SC-001 | T039, T116 | First-time guest completion sample |
| SC-002 | T116 | Reference-device menu latency distribution |
| SC-003 | T061, T116 | Inbox and kitchen visibility latency |
| SC-004 | T071, T073, T117 | 60 equivalent bills |
| SC-005 | T050, T074, T085, T103, T118 | 30 duplicate and concurrency cases |
| SC-006 | T060, T061, T118 | 20 mixed kitchen cases |
| SC-007 | T072, T073, T084, T117 | 20 split and reversal cases |
| SC-008 | T007–T010, T091, T092, T094, T121 | Restricted tenant, branch and guest evidence |
| SC-009 | T011, T013, T093, T116 | Budget boundaries and shared-network evidence |
| SC-010 | T100, T102, T119 | 20 outage and synchronization cases |
| SC-011 | T047, T082, T101, T103 | Ordering-period and deadline boundaries |
| SC-012 | T060, T109, T110 | Request-to-bill and batch traceability |
| SC-013 | T115, T120 | Eight combinations per screen |

## Dependencies and execution order

| Phase | Prerequisites | Independent completion boundary |
|---|---|---|
| 1 | Approved owner decisions | Baseline and implementation decisions |
| 2 | Phase 1 | Restricted persistence, effective authority and admission |
| 3 — US1 | Phase 2 | Administered publication |
| 4 — US2 | Phase 2 and publication contract | Anonymous menu and pending request |
| 5 — US3 | Phases 2–4 | Opening, inbox, refusal and protected approval preparation |
| 6 — US4 | US3 transaction contract | Complete atomic approval and kitchen workflow |
| 7 — US5 | US2 quotation and US3 approval contracts | Commercial parity and settlement protection |
| 8 — US6 | US3–US5 | Correction and lifecycle closure |
| 9 — US7 | Foundation and relevant public/staff routes | Integrated public protection |
| 10 — US8 | Accepted restaurant and kitchen contracts | Online boundary and register reconciliation |
| 11 — US9 | Stable lifecycle event contracts | Operational reconciliation |
| 12 | Integrated stories | Heavy-tier delivery evidence |

Service-charge integration is required for the affected commercial verification. Its scheduling does not prevent independent work on publication, public access, permissions, menu selection or the request lifecycle.

### Parallel execution examples

| Story | Independent test work |
|---|---|
| US1 | T027, T028 and T029 |
| US2 | T035 through T039 |
| US3 | T047 through T051 |
| US4 | T060 through T063 |
| US5 | T070 through T074 |
| US6 | T082 through T085 |
| US7 | T091 through T095 |
| US8 | T100 through T103 |
| US9 | T109 and T110 |

Parallel test development does not authorize overlapping edits to shared schema, bill, kitchen or migration files.

## Implementation strategy

### First internally demonstrable increment

Complete the foundation and publication contract, then demonstrate:

1. A manager publishes one branch and issues a table QR.
2. Staff open the table.
3. An anonymous guest submits directly.
4. A waiter refuses a suspected outside request.
5. Another request is approved atomically.
6. The approved portions reach the existing kitchen.
7. A second guest sees only their own progress.

This increment requires the mandatory admission and isolation controls even during internal demonstration.

### Complete delivery

Integrate existing commercial and offline dependencies, run the full acceptance matrix, satisfy the measurable outcomes and complete independent heavy-tier review.

## Task summary

| Phase | Tasks | Count |
|---|---|---:|
| Setup | T001–T005 | 5 |
| Foundation | T006–T026 | 21 |
| US1 | T027–T034 | 8 |
| US2 | T035–T046 | 12 |
| US3 | T047–T059 | 13 |
| US4 | T060–T069 | 10 |
| US5 | T070–T081 | 12 |
| US6 | T082–T090 | 9 |
| US7 | T091–T099 | 9 |
| US8 | T100–T108 | 9 |
| US9 | T109–T114 | 6 |
| Cross-cutting | T115–T127 | 13 |
| **Total** | **T001–T127** | **127** |

All 120 acceptance criteria and 13 success criteria have explicit test or verification assignments. No task is marked complete by this planning pass.

