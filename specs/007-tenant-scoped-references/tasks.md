---
description: "Implementation tasks for Ticket A — Tenant-Scoped References on Writes"
---

# Tasks: Tenant-Scoped References on Writes

**Feature**: `007-tenant-scoped-references`  
**Branch**: `claude/ticket-a-tenant-refs`  
**Input**: Design documents from `/specs/007-tenant-scoped-references/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [reference-validation.md](./contracts/reference-validation.md), [quickstart.md](./quickstart.md)  
**Constitution**: 1.1.0  
**Delivery**: Five heavy-tier PRs in PM-approved order. Slice 1 is the independently shippable MVP.

**Tests**: Mandatory. Independent test authorship, failing-first regression coverage, migration-backed two-tenant PGlite persistence tests and exact public-response comparisons are required.

**Organization**: Phases follow the five delivery slices agreed on 2026-12-12. US1 owns the work-order MVP. US2 covers the remaining business workflows. US3 applies across every slice and both supported error representations.

## Format: `[ID] [P?] [Story] Description`

- **[P]** identifies tasks that can run concurrently within the indicated execution group because they touch different files and have no unfinished dependencies.
- **[US1]** maps to authorized work-order creation, editing and indirect creation (P1).
- **[US2]** maps to consistent reference enforcement across business workflows (P1).
- **[US3]** maps to consistent, non-disclosing public refusals (P2).
- All paths are relative to the repository root.

## Path Conventions

- API handlers reside under `src/app/api/`.
- Route persistence tests reside under `src/app/api/__tests__/`.
- The shared validator and its tests reside under `src/lib/validation/`.
- Shared test utilities reside under `src/lib/db/test-support/`, outside Jest's automatic `__tests__` discovery.
- The operation-level acceptance inventory resides in `specs/007-tenant-scoped-references/acceptance-inventory.md`.

## Delivery Rules for Every Slice

### Required route-family test matrix

Every applicable route-family test task below must use isolated migrated PGlite storage, the real tenant transaction and the real scope loader. Exercise each applicable HTTP method and relationship category.

| Case | Required assertion |
|---|---|
| Authorized references | Existing create, update, conversion or association succeeds and persists the expected relationships |
| Missing reference | Well-formed nonexistent UUID produces the common HTTP 400 |
| Foreign reference | Tenant B UUID submitted by Tenant A produces the same response as the missing UUID |
| Out-of-scope reference | An A1 actor supplying an otherwise valid A2 relationship receives the same generic HTTP 400 |
| Company scope | Company-wide access continues to reject Tenant B relationships |
| Activity and empty scopes | Activity grants resolve correctly and empty grants allow no branch-dependent reference |
| Tenant-wide master | An authorized branch actor can use shared tenant records |
| Wrong parent | A same-tenant child belonging to another parent is refused |
| Optional references | Omission, permitted explicit clears, schema-specific empty strings and explicit resubmission retain their distinct behavior |
| Historical relationships | Unused historical relationships permit unrelated edits. Consumed or explicitly supplied relationships are validated |
| Mixed submissions | An invalid final line or association prevents partial document writes |
| Existing operation rules | Authentication, operation-level authorization, primary-resource lookup, hierarchy conflicts, optimistic locking and domain validation retain their existing outcomes |
| Rejection | Relevant persisted state remains unchanged and applicable external-effect spies record zero calls |

For every applicable family, exercise absent, `1` and unsupported `X-PosPay-Error-Contract` values. Compare raw response bytes within each representation, excluding only a generated request identifier where present. Assert the exact expected body, HTTP status and contract-relevant headers.

Where a classification genuinely does not apply, record the reason in the acceptance inventory. Do not introduce additional accepted request fields to manufacture coverage.

### Required implementation rules

- Call `assertReferencesAvailable(tx, session, refs)` inside the authenticated tenant transaction with the original session object.
- Collect supplied relationships and existing relationships actually consumed by the operation before their first business use.
- Retain explicit tenant predicates on subsequent reads, writes and joins.
- Preserve stronger existing locks and validate authoritative source documents and their children under compatible locks.
- Throw `ReferenceUnavailableError` through the transaction boundary. Call `referenceErrorResponse(request, error)` after rejection and before generic error handling.
- Preserve existing branch authorization, hierarchy, cross-branch permissions, financial calculations, inventory rules and primary-resource responses.
- Defer irreversible external effects until the relevant transaction succeeds.
- Extend the shared validator only for reference kinds with actual callers in the current slice.
- Preserve independent import-row outcomes and existing document-level transaction boundaries.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Establish the implementation baseline, delivery boundaries and reusable acceptance inventory.

- [x] T001 Verify the feature branch, record the exact implementation baseline and confirm Node.js 24, Jest and PGlite prerequisites against `package.json`, `package-lock.json`, `jest.config.js` and `.github/workflows/ci.yml` using `specs/007-tenant-scoped-references/quickstart.md`.
- [ ] T002 Reconcile the five dated PM decisions and obtain the required plan critique for `specs/007-tenant-scoped-references/plan.md` under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`.
- [ ] T003 Create `specs/007-tenant-scoped-references/acceptance-inventory.md` with one row per route and method, including slice, supplied and derived IDs, per-ID `identifier role` and `expected response`, ownership, scope, parent requirements, test path, test names, baseline and final results, contract equivalence, persistence evidence and exclusion reason.
- [ ] T004 Populate `specs/007-tenant-scoped-references/acceptance-inventory.md` from `spec.md` Appendix A and `plan.md`. Apply `contracts/reference-validation.md` §4 to every path, query, body, multipart and consumed ID. Separate primary targets, relationships, generated IDs, global catalogues and business identifiers.
- [ ] T005 Reconcile the initial inventory against exported API methods under `src/app/api/`, accepted schemas under `src/lib/validation/schemas/`, `src/lib/db/schema.ts`, `docs/pospay/specs/branch-writer-map.md`, `docs/pospay/specs/station-1.9-scoped-permissions.md` and `docs/pospay/specs/station-1.9b-scoped-reads.md`, recording additional applicable producers in `specs/007-tenant-scoped-references/acceptance-inventory.md`. Verify every identifier's role and expected response, including nested methods and conversion modes.
- [ ] T006 Run `/speckit-analyze` for the shared foundation and slice 1 against `specs/007-tenant-scoped-references/spec.md`, `specs/007-tenant-scoped-references/plan.md` and `specs/007-tenant-scoped-references/tasks.md`, resolving applicable blocking inconsistencies before implementation.

**Checkpoint**: The baseline, route inventory, PM decisions and slice 1 analysis are ready. Unresolved work confined to later slices does not delay a clean MVP analysis.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Establish the single transaction-bound validator, shared refusal mapper and reusable two-tenant test infrastructure.

**CRITICAL**: Complete this phase before integrating any production route. Deliver the foundation in the slice 1 PR.

### Tests and fixtures

- [x] T007 [P] Create `src/lib/db/test-support/tenant-reference-fixtures.ts` using `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`, with isolated storage, application-role wiring, teardown, two tenants, A1/A2 branches, activity grants, company, branch and empty-scope actors, fresh sessions, missing UUIDs and reusable parent fixtures.
- [x] T008 [P] Create `src/lib/db/test-support/tenant-reference-equivalence.ts` to exercise absent, supported and unsupported contract headers, compare raw response bytes and status, preserve existing `Vary` values, assert the exact contract bodies and exclude only an infrastructure-generated request identifier.
- [x] T009 [P] Add failing validator unit tests in `src/lib/validation/__tests__/tenant-references.test.ts` for UUID normalization, physical lookup deduplication, distinct parent requirements, empty collections, mixed sets, dedicated error identity and propagation of unrelated failures.
- [x] T010 [P] Add failing mapper tests in `src/lib/validation/__tests__/tenant-reference-errors.test.ts` for the exact legacy and version 1 responses, unsupported-version fallback, `Vary`, absence of parameters and details, unrelated errors returning `null`, and existing Arabic and English catalogue resolution.
- [x] T011 Add migration-backed two-tenant validator tests in `src/lib/validation/__tests__/tenant-references.pglite.test.ts` covering tenant-wide masters, direct branch stamps, branch identities, warehouse-derived scope, parent membership, authorized system catalogues, foreign custom catalogues, company and activity grants, empty scope and missing loaded scope.
- [x] T012 Extend `src/lib/validation/__tests__/tenant-references.pglite.test.ts` with repeated IDs under different parents, unresolved branches, incorrect catalogue ancestry, missing parents, attachment-source restrictions, rollback and mutable-reference stability through transaction completion.
- [x] T013 Extend `src/lib/validation/__tests__/tenant-references.pglite.test.ts` with statement-count assertions for empty input, one item, many distinct items, repeated items, mixed service/item/user batches and dependent parent sets, separating availability queries from business queries.
- [ ] T014 Run the new suites in `src/lib/validation/__tests__/tenant-references.test.ts`, `src/lib/validation/__tests__/tenant-reference-errors.test.ts` and `src/lib/validation/__tests__/tenant-references.pglite.test.ts` before implementing their behavior, recording the initial results in `specs/007-tenant-scoped-references/acceptance-inventory.md`.

### Shared validator implementation

- [x] T015 Define `ReferenceDb`, the closed `TenantReference` discriminated union, `ReferenceUnavailableError` and `assertReferencesAvailable(tx, session, refs)` in `src/lib/validation/tenant-references.ts` following `specs/007-tenant-scoped-references/contracts/reference-validation.md` §1 and `data-model.md` §1. Require `TenantReference.kind`, `TenantReference.id` and exactly the applicable context field for each non-simple variant from `TenantReference.workOrderId`, `TenantReference.inspectionId`, `TenantReference.templateId`, `TenantReference.vehicleTypeId`, `TenantReference.estimateId`, `TenantReference.targetEstimateId`, `TenantReference.saleId` and `TenantReference.insuranceCompanyId`. The variant `insuranceAssessorOfCompany` (`{ id, insuranceCompanyId }`) was added with the slice 1 estimate callers and is declared in `contracts/reference-validation.md` §1 and `data-model.md` §3 together with this task. Review round 1 (R1-06, R1-07, R1-08) added `ReferenceLockMode` and the optional `lock` of every variant, `lockReferences(tx, session, refs)` with `LockedReferences.row(kind, id)` and `LockedReferenceRow`, `normalizeReferenceId(value)` and the variant `inspectionTemplateForVehicle` (`{ id, vehicleTypeId }`); they are declared in `contracts/reference-validation.md` §1 and `data-model.md` §3 together with this task.
- [x] T016 Implement authenticated tenant and scope resolution in `src/lib/validation/tenant-references.ts` using `session.user.tenantId`, `scopeOf(session)` and the existing transaction-compatible Drizzle handle. Preserve missing-context failures and prohibit default company scope or ordinary scope elevation.
- [x] T017 Implement normalized UUID grouping, deduplicated `inArray` lookups, distinct relationship matching, empty-set success and a single availability query per participating table per independent set in `src/lib/validation/tenant-references.ts` according to `specs/007-tenant-scoped-references/research.md` R4.
- [x] T018 Implement tenant-wide checks in `src/lib/validation/tenant-references.ts` under `data-model.md` §3 for `customers.tenant_id`, `vehicles.tenant_id`, `users.tenant_id`, `cost_centers.tenant_id`, `service_types.tenant_id`, `items.tenant_id`, `insurance_companies.tenant_id`, `insurance_assessors.tenant_id`, `estimate_templates.tenant_id`, `tax_templates.tenant_id`. Preserve `users.id` identity, `insurance_assessors.insurance_company_id` eligibility and validation of copied `estimate_templates.items_template` references.
- [x] T019 Implement hierarchy, document and branch checks in `src/lib/validation/tenant-references.ts` using `branchFilter` and `warehouseBranchFilter` under `data-model.md` §§2–3 for `activities.tenant_id`, `branches.tenant_id`, `branches.id`, `branches.activity_id`, `warehouses.tenant_id`, `warehouses.branch_id`, `work_orders.tenant_id`, `work_orders.branch_id`, `appointments.tenant_id`, `appointments.branch_id`, `appointments.parent_appointment_id`, `insurance_estimates.tenant_id`, `insurance_estimates.warehouse_id`, `sales.tenant_id`, `sales.branch_id`, `payments.tenant_id`, `payments.branch_id`, `payments.sale_id`, `pos_opening_entries.tenant_id`, `pos_opening_entries.branch_id`.
- [x] T020 Implement parent and inventory membership in `src/lib/validation/tenant-references.ts` under `data-model.md` §3 for `work_order_services.tenant_id`, `work_order_services.work_order_id`, `work_order_parts.tenant_id`, `work_order_parts.work_order_id`, `vehicle_inspections.tenant_id`, `vehicle_inspections.work_order_id`, `vehicle_inspections.template_id`, `inspection_responses.tenant_id`, `inspection_responses.inspection_id`, `inspection_responses.checklist_item_id`, `inspection_damage_marks.tenant_id`, `inspection_damage_marks.inspection_id`, `inspection_damage_marks.diagram_view_id`, `inspection_photos.tenant_id`, `inspection_photos.inspection_id`, `inspection_photos.damage_mark_id`, `inspection_photos.response_id`, `inspection_photos.file_id`, `insurance_estimate_items.tenant_id`, `insurance_estimate_items.estimate_id`, `insurance_estimate_revisions.tenant_id`, `insurance_estimate_revisions.estimate_id`, `insurance_estimate_attachments.tenant_id`, `insurance_estimate_attachments.estimate_id`, `warehouse_stock.tenant_id`, `warehouse_stock.item_id`, `warehouse_stock.warehouse_id`, `item_serial_numbers.tenant_id`, `item_serial_numbers.item_id`, `item_serial_numbers.warehouse_id`.
- [x] T021 Implement catalogue ancestry in `src/lib/validation/tenant-references.ts` under `data-model.md` §3 for `vehicle_types.tenant_id`, `vehicle_type_diagram_views.tenant_id`, `vehicle_type_diagram_views.vehicle_type_id`, `inspection_templates.tenant_id`, `inspection_templates.vehicle_type_id`, `inspection_categories.tenant_id`, `inspection_categories.template_id`, `inspection_checklist_items.tenant_id`, `inspection_checklist_items.category_id`. Allow nullable owners only for eligible system defaults.
- [x] T022 Implement batched attachment membership and source resolution in `src/lib/validation/tenant-references.ts` using the semantics of `src/lib/files/attachment-access.ts` and `src/lib/branches/document-scope.ts`, covering `data-model.md` §3 `files.tenant_id`, `files.attached_to_type`, `files.attached_to_id` and `files.link_source_branch_id`, recognized parent types and non-widening rules.
- [x] T023 Add deterministic batched `FOR SHARE` locking of mutable references, warehouses and required parents in `src/lib/validation/tenant-references.ts` following `specs/007-tenant-scoped-references/research.md` R8, preserving existing `FOR UPDATE` locks and avoiding locks on nullable outer-join sides. Record lock targets, modes, order and lifetime through outer commit or rollback in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [x] T024 Implement `referenceErrorResponse(request, error)` in `src/lib/validation/tenant-references.ts` through `errorResponse` from `src/lib/errors/response.ts`, returning HTTP 400 with `{"error":"Validation failed"}` and the existing `VALIDATION_FAILED` descriptor when negotiated, returning `null` for unrelated errors.
- [x] T025 Run all foundational suites and reconcile failures in `src/lib/validation/tenant-references.ts`, `src/lib/validation/__tests__/tenant-references.test.ts`, `src/lib/validation/__tests__/tenant-reference-errors.test.ts` and `src/lib/validation/__tests__/tenant-references.pglite.test.ts`. Record passing batching, rollback, scope and mapper evidence in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [x] T026 Prove the validator half of FR-017 under `research.md` R8 in `src/lib/validation/__tests__/tenant-references.pglite.test.ts`: references read inside the caller's transaction stay valid until it commits or rolls back, and a concurrent invalidation that wins is refused without effects. PGlite by default; a `src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts` on a local throwaway Postgres only for a real race PGlite cannot reproduce (constitution III, precedent `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`), with the reason written in the test header. Route-level concurrency is T067a.
  - Review round 1, R1-15: the suite `src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts` is written and run against a local throwaway PostgreSQL 18 (two independent connections, a barrier between them, five cases). The PGlite block of T026 is the SEQUENTIAL check and says so; the race is proved by the `*.pg.test.ts` file. The failing-first evidence is in `specs/007-tenant-scoped-references/acceptance-inventory.md` §4.8.

**Checkpoint**: One shared validator handles the slice 1 reference kinds, enforces authenticated ownership and scope, preserves parent requirements, batches lookups, maintains transaction stability and produces the agreed public refusal.

---

## Phase 3: Slice 1 — Work Orders, Insurance Estimates and Appointment Conversions (Priority: P1) 🎯 MVP

**Stories**: US1, US2 and US3.

**Goal**: Resolve WSR-012 across direct work-order writes, child operations, inspections, invoicing and both indirect work-order creation paths.

**Independent Test**: Create and update authorized work orders with two tenants and separate branches. Refuse unavailable direct, nested and carried references without changing documents, counters, stock, financial records, files or notification state. Verify that both conversion paths preserve their source documents on rejection.

**PR boundary**: Include Phases 1–3, the shared validator, its immediate callers, the 22 write-capable route files below, applicable regression reconciliation and slice 1 evidence. Template administration belongs to slice 2. Independent sale creation belongs to slice 4.

**MVP release condition**: Slice 1 may ship independently after its own `/speckit-analyze` is clean and its mandatory implementation, test, review and CI gates pass.

### Tests for Slice 1 — Write First and Verify Failure

- [x] T027 [P] [US1] Add the WSR-012 failing create and update regression in `src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts` for every accepted customer, vehicle, warehouse, assignee, cost center, service type and inventory item relationship, including mixed-validity lines, confirmed mismatches and unchanged persisted state.
- [x] T028 [P] [US1] Add two-tenant inspection creation, editing, deletion, checklist, damage-mark and photo tests in `src/app/api/__tests__/tenant-refs-inspections.pglite.test.ts` covering system defaults, foreign templates, incorrect ancestry, wrong-parent children, mixed response batches and zero external storage effects on refusal.
- [x] T029 [P] [US1] Add two-tenant estimate creation, editing, deletion, item, template, attachment, submit, review, revise and conversion tests in `src/app/api/__tests__/tenant-refs-estimates.pglite.test.ts`, including wrong-parent lines, unavailable `insuranceCompanyId` and `assessorId` on POST and PUT, unavailable insurance links consumed by conversion, mixed attachment lists, `checkOnly`, previously linked work orders and unchanged source snapshots, counters and conversion links. Insurance relationships (Clarifications Q3): POST/PUT of an estimate validates `insurance_estimates.insurance_company_id` and `insurance_estimates.assessor_id`; conversion and `checkOnly` validate `insurance_estimates.work_order_id`, every id in `insurance_estimates.work_order_ids` and every `insurance_estimate_items.converted_to_work_order_id` they use; `claim_number` and `policy_number` are free text, not references. SC-009 for estimates: a refused estimate save creates no notification, and an estimate notification carries only this tenant's `insurance_company` and `claim_no` variables (the renderer exposes no assessor or policy variables, so none are asserted). Covers PUT/DELETE of a line whose `converted_to_work_order_id` points at an unavailable work order (refused with the generic 400) while a valid one keeps `CONVERTED_ITEM`.
- [x] T030 [P] [US1] Add two-tenant appointment create, update, recurrence, deletion, linked-work-order and `createWorkOrder` conversion tests in `src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts`, including unavailable stored references, separately supplied replacements, derived warehouses and unchanged source appointments.
- [x] T031 [P] [US3] Add cross-family response tests in `src/app/api/__tests__/tenant-refs-error-contract.pglite.test.ts` using `src/lib/db/test-support/tenant-reference-equivalence.ts` for byte-identical missing, foreign, wrong-parent and applicable A2 references, all three negotiation cases, generic localization and preserved operation-level errors. Test §4 primary inspection PUT/DELETE lookups separately from nested `inspectionId` and child relationship refusals.
- [x] T032 [US1] Extend `src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts` with part merging, part and service update/delete membership, technician assignment and clearing, invoice creation, cancellation, linked sale/payment handling, assignment history, notifications and dependent cleanup. SC-009 evidence for slice 1, not deferred to T195: for a refused save carrying a foreign customer, vehicle or insurance reference, assert no notification is created; for a valid save, assert the rendered work-order message contains only the current tenant's customer and vehicle variables the renderer supports (name, plate, make/model, VIN) and none of the other tenant's; estimate insurance variables are covered in T029.
- [x] T033 [US1] Extend `src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts` with unrelated historical edits, explicit revalidation of unchanged IDs, omitted and nullable fields, company and empty scope, scoped stock behavior, authorized hierarchy conflicts, valid mismatch acknowledgement and zero rejected-write effects.
- [x] T034 [P] [US3] Update only the supplied inaccessible warehouse refusal in `src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts` to require the clarified generic 400, retaining operation-level 403, stock privacy, no-order and unchanged-counter assertions.
- [x] T035 [P] [US3] Reconcile unavailable attachment-link expectations in `src/app/api/__tests__/branch-scope-review2-fixes.pglite.test.ts` with the generic 400 contract while preserving non-widening and no-copy assertions.
- [x] T036 [P] [US3] Reconcile unavailable attachment-link expectations in `src/app/api/__tests__/attachment-storage-private.pglite.test.ts` with the generic 400 contract while preserving private-file behavior and source-scope restrictions.
- [x] T036a [P] [US3] Update `src/app/api/__tests__/branch-round1-fixes.pglite.test.ts` (~lines 620–635): the appointment-to-work-order link test that expects `404` for another tenant's work order must expect the `400` `VALIDATION_FAILED` contract with the generic message, keep the `toBeNull()` no-write assertion and keep the neighbouring legitimate `409` cases unchanged. Listed in `quickstart.md` §7.
- [x] T037 [US1] Run `npx jest --ci --runInBand --runTestsByPath src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts -t "WSR-012"` against the original handlers and run the other new slice 1 suites before changing production routes. Record the exact commit, failing business assertions and persistence results in `specs/007-tenant-scoped-references/acceptance-inventory.md`.

**Failing-first checkpoint**: The retained WSR-012 regression demonstrates the reported incorrect behavior. Fixture failures, missing modules and setup errors do not satisfy this checkpoint. Record already-compliant cases separately.

### Implementation — Direct Work Orders

- [x] T038 [P] [US1] Integrate reference validation into POST `src/app/api/work-orders/route.ts` for `customerId`, `vehicleId`, `warehouseId`, `assignedTo`, `costCenterId`, `services[].serviceTypeId` and `parts[].itemId` before mismatch disclosure, stock queries, counters or inserts. Validate the vehicle's stored customer before use and preserve authorized `confirmCustomerMismatch` behavior.
- [x] T039 [P] [US1] Integrate locked PUT reference validation into `src/app/api/work-orders/[id]/route.ts` for supplied customer, vehicle, warehouse, assignee and cost center, including the previous assignee when copied to history. Preserve omission, permitted clears, optimistic locking and warehouse reassignment rules.
- [x] T040 [P] [US1] Integrate POST, PUT and DELETE into `src/app/api/work-orders/[id]/parts/route.ts` for inventory items, consumed warehouses, merged quantities and body/query `partId` membership under the authorized work order, following `data-model.md` §3 `work_order_parts.work_order_id`.
- [x] T041 [P] [US1] Integrate POST, PUT and DELETE into `src/app/api/work-orders/[id]/services/route.ts` for service types, technician `users.id`, body/query `serviceId` and permitted technician clearing, following `data-model.md` §3 `work_order_services.work_order_id`.
- [x] T042 [P] [US1] Integrate POST invoicing in `src/app/api/work-orders/[id]/invoice/route.ts` for the consumed customer, warehouse, cost center, service types, part items, sale, shift, serial/item/warehouse agreement and linked appointments before financial or stock effects. Preserve payment `reference` as text.
- [x] T043 [US1] Complete transition, cancellation and notification validation in `src/app/api/work-orders/[id]/route.ts` for consumed sales, payments, sale customers, warehouses, part items, appointments, estimates, converted estimate lines and effective notification customer/vehicle, treating `estimateAction` and `appointmentAction` as actions.
- [x] T044 [US1] Constrain DELETE cleanup in `src/app/api/work-orders/[id]/route.ts` to the authorized primary work order and matching tenant-owned inspections, appointments, estimates and converted estimate items before dependent changes.

### Implementation — Inspections

Apply `contracts/reference-validation.md` §4 in T046–T049. Preserve the primary `(id, inspectionId)` lookup and its 404 in T046. In T047–T049 validate `inspectionId` under the authorized order and return the generic 400 for unavailable relationships.

- [x] T045 [P] [US1] Integrate POST in `src/app/api/work-orders/[id]/inspections/route.ts` for the stored vehicle, vehicle type, supplied or selected template and copied checklist ancestry, preserving authorized system templates under `data-model.md` §3.
- [x] T046 [P] [US1] Integrate PUT and DELETE in `src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts` for the work-order/inspection parent chain and dependent photo/file membership, preserving the existing PUT schema.
- [x] T047 [P] [US1] Integrate POST in `src/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route.ts` for single and bulk `checklistItemId` values, validating all category/template relationships before the first upsert according to `data-model.md` §3 `inspection_checklist_items.category_id` and `inspection_categories.template_id`.
- [x] T048 [P] [US1] Integrate POST, PUT and DELETE in `src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts` for authorized diagram ancestry and body/query `markId` membership according to `data-model.md` §3 `vehicle_type_diagram_views.vehicle_type_id` and `inspection_damage_marks.inspection_id`.
- [x] T049 [P] [US1] Integrate POST and DELETE in `src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts` for multipart `damageMarkId`, `responseId`, query `photoId` and existing photo/file membership before storage or deletion. Preserve internally generated file IDs. Storage lifecycle: references are validated before any object is written; if the transaction fails after a new object was stored, the new object is deleted in a compensating step (never a pre-existing deduplicated object still referenced by another row); test a forced transaction failure after the upload and assert no new object and no row remain.

### Implementation — Insurance Estimates

- [x] T050 [P] [US1] Integrate POST in `src/app/api/insurance-estimates/route.ts` for customer, vehicle, warehouse, insurance company, assessor and every service/item line before tax calculation, vehicle mismatch disclosure and insertion. Preserve direct-estimate eligibility and `data-model.md` §3 `insurance_assessors.insurance_company_id`.
- [x] T051 [P] [US1] Integrate PUT and DELETE in `src/app/api/insurance-estimates/[id]/route.ts` for supplied customer, vehicle, insurance company and assessor, stored warehouse scope, hold-stock inventory, effective notification customer, legacy attachments and dependent lines. Preserve the existing absence of a replacement warehouse input.
- [x] T052 [P] [US1] Integrate POST, PUT and DELETE in `src/app/api/insurance-estimates/[id]/items/route.ts`, treating POST `itemId` as inventory and PUT/DELETE `itemId` as an estimate line. Enforce `data-model.md` §3 `insurance_estimate_items.estimate_id`, consumed inventory and warehouse relationships. PUT/DELETE also validate the line's `insurance_estimate_items.converted_to_work_order_id` before reading that work order's status; an unavailable one is refused with the generic 400, a valid one keeps the existing `CONVERTED_ITEM` behaviour.
- [x] T053 [P] [US1] Integrate POST in `src/app/api/insurance-estimates/[id]/apply-template/route.ts` for the tenant-owned template and all copied `serviceTypeId` and `itemId` values in `data-model.md` §3 `estimate_templates.items_template`, validating the complete expansion before insertion.
- [x] T054 [P] [US1] Integrate POST and DELETE in `src/app/api/insurance-estimates/[id]/attachments/route.ts` for consumed deduplication relationships and query `attachmentId`, requiring `files.attached_to_type = 'estimate'` and matching `files.attached_to_id` under `data-model.md` §3 before external effects. Storage lifecycle: references are validated before any object is written; if the transaction fails after a new object was stored, the new object is deleted in a compensating step (never a pre-existing deduplicated object still referenced by another row); test a forced transaction failure after the upload and assert no new object and no row remain.
- [x] T055 [P] [US1] Integrate POST in `src/app/api/insurance-estimates/[id]/attachments/link/route.ts` for every `attachmentIds[]` entry, batched source-parent membership and effective scope, retaining private flags, durable source stamps and non-widening behavior. Reject the whole list before copying.
- [x] T056 [P] [US1] Integrate POST in `src/app/api/insurance-estimates/[id]/submit/route.ts` for locked warehouse, customer, vehicle, insurance company, snapshot lines, service types and inventory items before revision creation.
- [x] T057 [P] [US1] Integrate PUT in `src/app/api/insurance-estimates/[id]/review/route.ts` for every `items[].id` and consumed inventory reference before edits or aggregate recalculation, preserving editable-line and review-state restrictions.
- [x] T058 [P] [US1] Integrate POST in `src/app/api/insurance-estimates/[id]/revise/route.ts` for the authoritative warehouse, customer, vehicle, insurance company, revision lines, service types and item references before snapshotting. Preserve `changeReason` as text.
- [x] T059 [P] [US1] Rework POST in `src/app/api/insurance-estimates/[id]/convert/route.ts` to use the locked estimate and authoritative line set for both `checkOnly` and conversion. Validate `itemAdjustments[].itemId`, carried insurance and master references, service/item lines, existing work orders and converted-line links before stock disclosure or writes, preserving `data-model.md` §5 `insurance_estimates.work_order_id` and `insurance_estimates.work_order_ids`. Conversion consumes `workOrderId`, `workOrderIds[]` and `items[].convertedToWorkOrderId`; it does not consume `insuranceCompanyId` or `assessorId` (those are validated on estimate POST/PUT by T050/T051).

### Implementation — Appointments

- [x] T060 [P] [US1] Integrate POST in `src/app/api/appointments/route.ts` for customer, vehicle, service type and the vehicle owner used for mismatch disclosure, preserving default-branch authorization, recurrence and internally generated parent IDs.
- [x] T061 [P] [US1] Integrate ordinary PUT in `src/app/api/appointments/[id]/route.ts` for supplied customer, vehicle, service type, work order and applicable warehouse, including the current linked work order when consulted. Preserve scheduling, branch stamps and notification requirements.
- [x] T062 [US1] Integrate `createWorkOrder` PUT in `src/app/api/appointments/[id]/route.ts` using the locked appointment, stored customer, vehicle and service type, effective warehouse and all explicitly supplied relationships. Preserve source-copy semantics and warehouse/appointment branch agreement.
- [x] T063 [US1] Constrain DELETE in `src/app/api/appointments/[id]/route.ts` to tenant-owned linked work orders and recurring children when consumed, enforcing `data-model.md` §3 `appointments.parent_appointment_id`.

### Read-Only Dispositions

- [x] T064 [US2] Record GET activity history in `src/app/api/work-orders/[id]/activity/route.ts`, GET revisions in `src/app/api/insurance-estimates/[id]/revisions/route.ts` and GET attachment selection in `src/app/api/insurance-estimates/attachments/browse/route.ts` as read-only exclusions in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [x] T065 [US2] Record POST scheduling lookup in `src/app/api/appointments/check-conflicts/route.ts` and POST customer lookup in `src/app/api/appointments/check-customer/route.ts` as non-writing operations in `specs/007-tenant-scoped-references/acceptance-inventory.md`, retaining their existing read protections.

### Slice 1 Verification and PR Boundary

- [x] T066 [US3] Verify every applicable slice 1 handler uses the dedicated mapper only after transaction rejection and confirm exact response equivalence in `src/app/api/__tests__/tenant-refs-error-contract.pglite.test.ts`, including preserved 401, operation-level 403, primary-resource 404, hierarchy 409 and malformed-input responses.
- [x] T067a [US1] Prove the route half of FR-017 after T059 and before T068 in `src/app/api/__tests__/tenant-refs-estimate-convert-sequential.pglite.test.ts`: estimate conversion and estimate-line edits (both orderings) either convert with valid references or refuse without writing a work order, stock movement or line link. Same PGlite-first rule as T026: the PGlite suite is the SEQUENTIAL check (it waits for the first request to finish before it starts the second one, because PGlite hands one session to every checkout) and it no longer claims to prove the race. The race is proved in `src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts` on a local throwaway Postgres, with two independent connections and a barrier between them. Record both orderings and outcomes in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [x] T067 [US1] Rerun the retained WSR-012 regression, all six proposed suites and existing regression suites listed in `specs/007-tenant-scoped-references/quickstart.md` §§4–8, including `src/app/api/__tests__/insurance-estimate-convert.pglite.test.ts`, `src/app/api/__tests__/money-work-orders.pglite.test.ts` and `src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts`.
- [ ] T068 [US1] Complete slice 1 evidence in `specs/007-tenant-scoped-references/acceptance-inventory.md` for all 22 write-capable files and five read-only dispositions, including SC-002 through SC-009, SC-011, before/after WSR-012 results, exact tested commit and intentional status changes.
- [ ] T069 [US1] Run the four mandatory gates in `specs/007-tenant-scoped-references/quickstart.md` §9 and complete heavy-tier review, debate, findings disposition, GitHub Codex review and CI under `docs/pospay/PIPELINE.md` for the standalone slice 1 PR.

**Checkpoint — MVP**: All direct and indirect work-order creation paths meet the reference contract. Authorized behavior and Station 2.6 renderer isolation remain intact. The PM may merge this slice independently. Ticket A remains open.

---

## Phase 4: Slice 2 — Master Data and Catalogue Relationships (Priority: P1)

**Stories**: US2 and US3.

**Goal**: Apply the same reference policy to shared masters, customer and vehicle relationships, item associations, insurance administration and reusable catalogues.

**Independent Test**: Authorized branch users can use tenant-wide masters. Foreign, missing, wrong-parent and applicable out-of-scope relationships are refused consistently without changing existing master records or associations.

**PR boundary**: Extend the existing validator only for master-data callers. Include template administration. Preserve slice 1 template consumption and defer stock-specific writers to slice 3.

### Tests for Slice 2 — Write First and Verify Failure

- [ ] T070 [P] [US2] Add the two-tenant matrix for customer and supplier creation, updates, payment-term relationships and manual credit behavior in `src/app/api/__tests__/tenant-refs-parties.pglite.test.ts`, including omitted and explicitly cleared terms and external tax identifiers.
- [ ] T071 [P] [US2] Add the two-tenant matrix for vehicle ownership changes, tenant/system vehicle types and global catalogue consistency in `src/app/api/__tests__/tenant-refs-vehicles.pglite.test.ts`.
- [ ] T072 [P] [US2] Add the two-tenant matrix for item creation, updates, replacement items, categories, suppliers, tax templates, derived stock locations, compatibility and modifier associations in `src/app/api/__tests__/tenant-refs-items.pglite.test.ts`.
- [ ] T073 [P] [US2] Add the two-tenant matrix for insurance companies, assessors and estimate-template JSON relationships in `src/app/api/__tests__/tenant-refs-insurance-masters.pglite.test.ts`.
- [ ] T074 [P] [US2] Add the two-tenant matrix for inspection template cloning, categories, checklist items, diagram ancestry, service groups, payment-term templates and tax-template relationships in `src/app/api/__tests__/tenant-refs-catalogues.pglite.test.ts`.
- [ ] T075 [P] [US3] Add slice 2 shared-kind tests in `src/lib/validation/__tests__/tenant-references-masters.pglite.test.ts` for ownership, parent membership, mixed batches and query counts. Require the response-equivalence helper in each applicable slice 2 family suite.
- [ ] T076 [US2] Run the new slice 2 suites against unchanged master-data handlers, record failing assertions and already-compliant cases, and resolve slice-specific `/speckit-analyze` findings in `specs/007-tenant-scoped-references/acceptance-inventory.md` before production changes.

### Implementation for Slice 2

- [ ] T077 [US2] Extend `src/lib/validation/tenant-references.ts` for actual slice 2 callers under `data-model.md` §4. Check `suppliers.tenant_id`, `categories.tenant_id`, `categories.parent_id`, `payment_terms.tenant_id`, `payment_terms_templates.tenant_id`, `payment_terms_template_items.tenant_id`, `payment_terms_template_items.template_id`, `payment_terms_template_items.payment_term_id`, `item_supplier_costs.tenant_id`, `item_supplier_costs.item_id`, `item_supplier_costs.supplier_id`, `modifier_groups.tenant_id`, `part_compatibility.tenant_id`, `part_compatibility.item_id`, `part_compatibility.make_id`, `part_compatibility.model_id`. Apply `items.tenant_id` to replacements and preserve global `vehicle_models.make_id` consistency.
- [ ] T078 [P] [US2] Validate accepted payment-term and related business references in POST `src/app/api/customers/route.ts` and PUT `src/app/api/customers/[id]/route.ts`, preserving `data-model.md` §3 `customers.tax_id` as an external identifier.
- [ ] T079 [P] [US2] Verify POST `src/app/api/customers/[id]/credit/route.ts` retains the authorized primary customer and internally controlled credit references. Record the absence of client-established sale or overpayment links and preserve existing credit calculations.
- [ ] T080 [P] [US2] Validate customer and vehicle-type relationships in POST `src/app/api/vehicles/route.ts` and PUT `src/app/api/vehicles/[id]/route.ts`, preserving accepted make/model text, authorized ownership changes and the global catalogue rules in `data-model.md` §3.
- [ ] T081 [P] [US2] Validate applicable category, supplier, replacement item, tax-template and derived warehouse references in `src/app/api/items/route.ts` and `src/app/api/items/[id]/route.ts` before stock initialization or master updates, preserving existing supplier eligibility and field-specific nullability.
- [ ] T082 [P] [US2] Enforce parent-item and compatibility membership in POST/DELETE `src/app/api/items/[id]/compatibility/route.ts`, preserving global `vehicle_models.make_id` consistency under `data-model.md` §§3–4.
- [ ] T083 [P] [US2] Validate bulk item and group membership in `src/app/api/modifier-groups/[id]/items/route.ts`, including supplied associations and existing parent permissions. Enforce matching modifier parents in `src/app/api/modifier-groups/[id]/modifiers/route.ts` and `src/app/api/modifier-groups/[id]/modifiers/[modifierId]/route.ts`.
- [ ] T084 [P] [US2] Validate supplied payment-term templates and consumed supplier relationships in `src/app/api/suppliers/route.ts` and `src/app/api/suppliers/[id]/route.ts`, preserving tenant-wide supplier availability and `data-model.md` §3 `suppliers.tax_id` classification.
- [ ] T085 [P] [US2] Verify relationship-bearing operations and document identifier-free master writes in `src/app/api/insurance-companies/route.ts` and `src/app/api/insurance-companies/[id]/route.ts`, preserving existing company maintenance behavior.
- [ ] T086 [P] [US2] Validate supplied and consumed insurance company relationships in `src/app/api/insurance-assessors/route.ts` and `src/app/api/insurance-assessors/[id]/route.ts` according to `data-model.md` §3 `insurance_assessors.insurance_company_id`.
- [ ] T087 [P] [US2] Validate every supplied `itemsTemplate[].serviceTypeId` and `itemsTemplate[].itemId` before storing template JSON in `src/app/api/estimate-templates/route.ts` and `src/app/api/estimate-templates/[id]/route.ts` according to `data-model.md` §3 `estimate_templates.items_template`.
- [ ] T088 [P] [US2] Validate vehicle types, clone source templates, category parents and checklist membership in `src/app/api/inspection-templates/route.ts`, `src/app/api/inspection-templates/[id]/route.ts`, `src/app/api/inspection-templates/[id]/categories/route.ts` and `src/app/api/inspection-templates/[id]/items/route.ts`, preserving documented system defaults.
- [ ] T089 [P] [US2] Enforce applicable vehicle-type and diagram relationships in `src/app/api/vehicle-types/[id]/diagram-views/route.ts` and `src/app/api/vehicle-types/[id]/diagram/route.ts`, preserving authorized system ownership and existing file behavior.
- [ ] T090 [P] [US2] Validate accepted service-group and catalogue relationships in `src/app/api/service-types/route.ts`, `src/app/api/service-types/[id]/route.ts`, `src/app/api/labor-guides/route.ts` and `src/app/api/labor-guides/[id]/route.ts`, preserving global make/model consistency.
- [ ] T091 [P] [US2] Validate template-line membership and supplied payment-term IDs in `src/app/api/accounting/payment-terms-templates/route.ts` and `src/app/api/accounting/payment-terms-templates/[id]/route.ts`, covering `data-model.md` §4 payment-term and template membership before replacing any children.
- [ ] T092 [P] [US2] Validate applicable tax-template account relationships in `src/app/api/accounting/tax-templates/route.ts` and `src/app/api/accounting/tax-templates/[id]/route.ts`, preserving existing account eligibility and tax calculations.
- [ ] T093 [P] [US2] Validate complete submitted item sets in `src/app/api/items/bulk-price-update/route.ts`, preserving existing pricing and batch semantics. Classify the lookup behavior in `src/app/api/items/bulk-price-update/preview/route.ts`.
- [ ] T094 [US2] Record the GET-only dispositions for `src/app/api/items/[id]/supplier-costs/route.ts`, `src/app/api/items/[id]/warehouse-stock/route.ts` and `src/app/api/items/[id]/modifier-groups/route.ts` in `specs/007-tenant-scoped-references/acceptance-inventory.md`, tracing actual association writers to their owning slices. Reconcile `src/app/api/categories/route.ts` and `src/app/api/categories/[id]/route.ts` against their accepted schemas.

### Slice 2 Verification and PR Boundary

- [ ] T095 [US3] Run the slice 2 family suites with `src/lib/db/test-support/tenant-reference-equivalence.ts`, confirming byte-identical refusals, applicable branch cases, tenant-wide sharing and unchanged master records. Complete operation-level evidence in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [ ] T096 [US2] Run the mandatory gates and heavy-tier review sequence in `docs/pospay/PIPELINE.md` for the master-data-only PR, retaining passing slice 1 regression coverage and recording results in `specs/007-tenant-scoped-references/acceptance-inventory.md`.

**Checkpoint**: Master-data and catalogue writers enforce the shared contract. Shared tenant records and documented global catalogues remain usable through authorized workflows.

---

## Phase 5: Slice 3 — Inventory, Branches and POS Operations (Priority: P1)

**Stories**: US2 and US3.

**Goal**: Apply consistent ownership, scope, hierarchy and parent requirements to inventory identifiers, stock movements, assignments, POS profiles and shifts.

**Independent Test**: A1 and activity-scoped users can perform authorized inventory operations. Unavailable references produce the generic refusal. Valid cross-branch transfers continue to follow their existing action-specific permissions.

**PR boundary**: Include inventory, hierarchy, assignment and POS writers. Preserve existing cross-branch policies and defer independent sale and purchase documents to slice 4.

### Tests for Slice 3 — Write First and Verify Failure

- [ ] T097 [P] [US2] Add the two-tenant matrix for activities, branches, warehouse creation and changes, branch assignments, user scopes and user warehouses in `src/app/api/__tests__/tenant-refs-branches.pglite.test.ts`.
- [ ] T098 [P] [US2] Add the two-tenant matrix for batches, serial numbers, item agreement, supplier membership and warehouse reassignment in `src/app/api/__tests__/tenant-refs-inventory-identifiers.pglite.test.ts`.
- [ ] T099 [P] [US2] Add the two-tenant matrix for warehouse stock, bulk adjustments, stock takes, wrong-parent count lines and completion in `src/app/api/__tests__/tenant-refs-stock.pglite.test.ts`, comparing quantities, movements, adjustments and counters before and after refusal.
- [ ] T100 [P] [US2] Add the two-tenant matrix for transfer creation, shipment, receipt and cancellation in `src/app/api/__tests__/tenant-refs-transfers.pglite.test.ts`, covering permitted counterpart branches, foreign endpoints, serial membership and action-specific authorization.
- [ ] T101 [P] [US2] Add the two-tenant matrix for POS profiles, users, item groups, warehouses, opening entries and closing entries in `src/app/api/__tests__/tenant-refs-pos.pglite.test.ts`, including existing shift readiness and branch hierarchy conflicts.
- [ ] T102 [P] [US3] Add shared scope and batching tests in `src/lib/validation/__tests__/tenant-references-inventory.pglite.test.ts` for branch identities, hierarchy membership, warehouse-derived records, stock-take parents, transfer counterpart policy and POS relationships. Use the equivalence helper in all applicable slice 3 route suites.
- [ ] T103 [US2] Execute the slice 3 suites against unchanged handlers and record failing business assertions, compliant controls and slice-specific analysis results in `specs/007-tenant-scoped-references/acceptance-inventory.md` before production changes.

### Implementation for Slice 3

- [ ] T104 [US2] Extend `src/lib/validation/tenant-references.ts` for actual slice 3 callers under `data-model.md` §4. Preserve workflow-specific counterpart rules and check `user_scopes.tenant_id`, `user_scopes.user_id`, `user_scopes.activity_id`, `user_scopes.branch_id`, `user_warehouses.tenant_id`, `user_warehouses.user_id`, `user_warehouses.warehouse_id`, `stock_movements.tenant_id`, `stock_movements.branch_id`, `stock_movements.warehouse_id`, `stock_movements.item_id`, `stock_transfers.tenant_id`, `stock_transfers.from_branch_id`, `stock_transfers.to_branch_id`, `stock_transfers.from_warehouse_id`, `stock_transfers.to_warehouse_id`, `stock_takes.tenant_id`, `stock_takes.warehouse_id`, `item_batches.tenant_id`, `item_batches.warehouse_id`, `item_batches.item_id`, `item_serial_numbers.tenant_id`, `item_serial_numbers.item_id`, `item_serial_numbers.warehouse_id`, `pos_profiles.tenant_id`, `pos_profiles.branch_id`, `pos_profiles.warehouse_id`.
- [ ] T105 [P] [US2] Validate consumed default branches and warehouse relationships in `src/app/api/warehouses/route.ts` and `src/app/api/warehouses/[id]/route.ts`, preserving company authorization, primary-resource checks, existing activation rules and tenant-constrained dependent cleanup.
- [ ] T106 [P] [US2] Validate inventory item, cost center and applicable warehouse/branch relationships in POST `src/app/api/warehouses/[id]/stock/route.ts` before stock changes, movement creation or posting.
- [ ] T107 [P] [US2] Classify and enforce applicable hierarchy relationships in `src/app/api/activities/route.ts` and `src/app/api/activities/[id]/route.ts`, preserving company-only administration, default and deactivation rules without adding unsupported identifiers.
- [ ] T108 [P] [US2] Validate activity ownership and existing hierarchy requirements in POST `src/app/api/branches/route.ts` and PATCH `src/app/api/branches/[id]/route.ts` according to `data-model.md` §3 `branches.activity_id`.
- [ ] T109 [P] [US2] Validate complete `warehouseIds` and `posProfileIds` sets before moving assignments in PATCH `src/app/api/branches/[id]/assignments/route.ts`, preserving hierarchy locking, profile/warehouse agreement and durable attachment-source stamps.
- [ ] T110 [P] [US2] Validate activity and branch grants, user membership and warehouse assignments in `src/app/api/users/[id]/scope/route.ts`, `src/app/api/users/[id]/warehouses/route.ts` and applicable user creation in `src/app/api/users/route.ts`, preserving company-only scope administration under `data-model.md` §4.
- [ ] T111 [P] [US2] Validate parent items, optional suppliers and warehouse relationships in POST `src/app/api/items/[id]/batches/route.ts`, and consumed batch relationships in PUT `src/app/api/item-batches/[id]/route.ts`, retaining warehouse-derived scope and accepted update fields.
- [ ] T112 [P] [US2] Validate parent items, effective warehouses and consumed serial relationships in POST `src/app/api/items/[id]/serial-numbers/route.ts` and PUT `src/app/api/serial-numbers/[id]/route.ts`, preserving authorized movement history and warehouse changes.
- [ ] T113 [P] [US2] Validate both tenant-owned transfer endpoints, items and consumed serial relationships in `src/app/api/stock-transfers/route.ts` and `src/app/api/stock-transfers/[id]/route.ts`, preserving source authorization for creation/shipment, destination authorization for receipt and either-end authorization for cancellation.
- [ ] T114 [P] [US2] Validate stock-take warehouse, category and consumed inventory relationships in `src/app/api/stock-takes/route.ts` and `src/app/api/stock-takes/[id]/route.ts`, preserving existing stock-take state restrictions.
- [ ] T115 [P] [US2] Validate all submitted stock-take line IDs against their exact parent before the first count update in `src/app/api/stock-takes/[id]/items/route.ts`, including stored inventory references used for valuation.
- [ ] T116 [P] [US2] Validate the authoritative counted-line set, effective warehouse and item references in `src/app/api/stock-takes/[id]/complete/route.ts` before adjustment and movement creation.
- [ ] T117 [P] [US2] Validate complete item and warehouse sets in `src/app/api/stock-adjustments/bulk/route.ts` before adjustment effects, preserving existing atomicity and classifying `src/app/api/stock-adjustments/bulk/preview/route.ts` according to its actual operation.
- [ ] T118 [P] [US2] Validate applicable branch, warehouse, user, cost center, default customer and category references in `src/app/api/pos-profiles/route.ts` and `src/app/api/pos-profiles/[id]/route.ts`, preserving existing profile and warehouse hierarchy agreement.
- [ ] T119 [P] [US2] Validate supplied profile associations and exact parent membership in `src/app/api/pos-profiles/[id]/users/route.ts`, `src/app/api/pos-profiles/[id]/item-groups/route.ts` and applicable relationships in `src/app/api/pos-profiles/[id]/payment-methods/route.ts`.
- [ ] T120 [P] [US2] Validate applicable profile, warehouse, user and consumed shift relationships in `src/app/api/pos-opening-entries/route.ts` and `src/app/api/pos-opening-entries/[id]/route.ts`, retaining existing opening-entry authorization and readiness checks.
- [ ] T121 [P] [US2] Validate the locked opening entry, supplied or consumed profile, and related closing-entry membership in `src/app/api/pos-opening-entries/[id]/close/route.ts` and `src/app/api/pos-closing-entries/[id]/route.ts` before reconciliation, preserving drawer and posting rules.
- [ ] T122 [US2] Record GET-only dispositions for `src/app/api/item-batches/route.ts`, `src/app/api/serial-numbers/route.ts` and `src/app/api/stock-movements/route.ts` in `specs/007-tenant-scoped-references/acceptance-inventory.md`, linking stock movement creation to the actual producing operations.

### Slice 3 Verification and PR Boundary

- [ ] T123 [US3] Execute the slice 3 suites and existing `src/app/api/__tests__/branch-scope-cross-branch-writers.pglite.test.ts`, `src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts` and `src/lib/branches/__tests__/scope-loader.pglite.test.ts`. Record reference-versus-operation response distinctions and unchanged inventory evidence in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [ ] T124 [US2] Run the mandatory gates and heavy-tier review sequence in `docs/pospay/PIPELINE.md` for the inventory and branches PR, recording exact tested commit, transfer policy results and CI evidence in `specs/007-tenant-scoped-references/acceptance-inventory.md`.

**Checkpoint**: Inventory identifiers, branch assignments, stock operations and shifts preserve authorized workflows and reject unavailable relationships before dependent changes.

---

## Phase 6: Slice 4 — Sales, Purchasing and Procurement (Priority: P1)

**Stories**: US2 and US3.

**Goal**: Enforce reference availability throughout sale and purchase creation, updates, returns, payments, procurement conversions and receipt processing.

**Independent Test**: Authorized sales and purchasing documents persist with their expected financial and inventory effects. A missing, foreign, out-of-scope or wrong-parent reference leaves the affected document, source links, stock, payments, drawer and ledger unchanged.

**PR boundary**: Include independent sale creation and its work-order association, held sales, sales orders, purchases, purchase orders, procurement documents and their related conversions. Preserve existing financial policy.

### Tests for Slice 4 — Write First and Verify Failure

- [ ] T125 [P] [US2] Add the two-tenant matrix for sales creation, updates, cancellations, returns, original-line membership, work-order links, shifts, serialized inventory and payments in `src/app/api/__tests__/tenant-refs-sales.pglite.test.ts`.
- [ ] T126 [P] [US2] Add the two-tenant matrix for held carts, nested item relationships, performers, sales orders and invoice conversion in `src/app/api/__tests__/tenant-refs-sales-orders.pglite.test.ts`, covering source and counter rollback.
- [ ] T127 [P] [US2] Add the two-tenant matrix for purchases, purchase lines, payment relationships, returns, batch allocations and supplier membership in `src/app/api/__tests__/tenant-refs-purchases.pglite.test.ts`.
- [ ] T128 [P] [US2] Add the two-tenant matrix for purchase orders, nested lines, receipt creation, receipt reversal, invoice conversion and bulk actions in `src/app/api/__tests__/tenant-refs-purchase-orders.pglite.test.ts`.
- [ ] T129 [P] [US2] Add the two-tenant matrix for requisitions, quotations, related items, approved conversions and procurement attachments in `src/app/api/__tests__/tenant-refs-procurement.pglite.test.ts`.
- [ ] T130 [P] [US3] Add shared financial-document membership and batching tests in `src/lib/validation/__tests__/tenant-references-commerce.pglite.test.ts`, including original-sale lines, order lines, receipt parents and document-derived warehouses. Require raw response equivalence and financial rollback checks in each applicable route suite.
- [ ] T131 [US2] Run all slice 4 suites against unchanged handlers, recording failing assertions, compliant cases, applicable money regressions and slice-specific analysis results in `specs/007-tenant-scoped-references/acceptance-inventory.md` before production changes.

### Implementation for Slice 4

- [ ] T132 [US2] Extend `src/lib/validation/tenant-references.ts` for actual slice 4 callers under `data-model.md` §4. Check `sale_items.tenant_id`, `sale_items.sale_id`, `sale_items.original_sale_item_id`, `held_sales.tenant_id`, `held_sales.branch_id`, `sales_orders.tenant_id`, `sales_orders.warehouse_id`, `purchases.tenant_id`, `purchases.branch_id`, `purchases.purchase_order_id`, `purchase_items.tenant_id`, `purchase_items.purchase_id`, `purchase_payments.tenant_id`, `purchase_payments.purchase_id`, `purchase_orders.tenant_id`, `purchase_orders.branch_id`, `purchase_order_items.tenant_id`, `purchase_order_items.purchase_order_id`, `purchase_receipts.tenant_id`, `purchase_receipts.warehouse_id`, `purchase_receipts.purchase_order_id`, `purchase_receipt_items.tenant_id`, `purchase_receipt_items.receipt_id`, `purchase_receipt_items.purchase_order_item_id`, `purchase_requisitions.tenant_id`, `purchase_requisitions.cost_center_id`, `supplier_quotations.tenant_id`, `supplier_quotations.supplier_id`, `supplier_quotations.requisition_id`, `supplier_quotations.converted_to_po_id`.
- [ ] T133 [P] [US2] Integrate POST in `src/app/api/sales/route.ts` for accepted customer, vehicle, warehouse, cost center, shift/profile, held sale, work order, restaurant order, sales order, original sale/line, item, tax-template, performer, batch, serial and applicable payment relationships before their first business use. Preserve authorized return and branch derivation rules.
- [ ] T134 [P] [US2] Integrate PUT in `src/app/api/sales/[id]/route.ts` for supplied and consumed cancellation, return, original-line, stock, customer, work-order and sales-order relationships under the locked primary sale.
- [ ] T135 [P] [US2] Integrate POST in `src/app/api/sales/[id]/payments/route.ts` for authorized sale, customer, collector shift, cost center and consumed payment relationships before payment, drawer, credit or ledger effects.
- [ ] T136 [P] [US2] Validate applicable payment-link associations in `src/app/api/sales/[id]/payment-link/route.ts` and `src/app/api/sales/[id]/payment-link/check/route.ts`, preserving the distinction between tenant-owned relationships, provider identifiers and existing payment-state checks.
- [ ] T137 [P] [US2] Validate authorized customer, vehicle, warehouse, opening entry, nested cart item and performer relationships in `src/app/api/held-sales/route.ts` and `src/app/api/held-sales/[id]/route.ts`, preserving existing branch and shift derivation.
- [ ] T138 [P] [US2] Validate customer, vehicle, warehouse and every applicable item relationship in `src/app/api/sales-orders/route.ts` and `src/app/api/sales-orders/[id]/route.ts`, preserving warehouse-derived scope and existing order-state rules.
- [ ] T139 [P] [US2] Validate locked sales-order relationships, fulfilled line membership, cost center, warehouse, customer, vehicle and carried item references in `src/app/api/sales-orders/[id]/create-invoice/route.ts` before invoice creation and source updates.
- [ ] T140 [P] [US2] Validate applicable supplier, warehouse, purchase order, cost center, payment terms, tax template, item and stock relationships in `src/app/api/purchases/route.ts` and `src/app/api/purchases/[id]/route.ts` before calculation, submission, cancellation or deletion effects.
- [ ] T141 [P] [US2] Validate inventory references and exact purchase-line membership in `src/app/api/purchases/[id]/items/route.ts` and `src/app/api/purchases/[id]/items/[itemId]/route.ts`, distinguishing inventory item IDs from purchase-line IDs.
- [ ] T142 [P] [US2] Validate consumed supplier, purchase, payment, cost center and related accounting references in `src/app/api/purchases/[id]/payments/route.ts` before payment or posting effects.
- [ ] T143 [P] [US2] Validate original purchase lines, batch allocations, items, effective warehouse and applicable supplier relationships in `src/app/api/purchases/[id]/return/route.ts`, preserving established cross-branch permissions and return limits.
- [ ] T144 [P] [US2] Validate supplier, warehouse, source procurement documents, tax templates and item relationships in `src/app/api/purchase-orders/route.ts` and `src/app/api/purchase-orders/[id]/route.ts`, preserving primary-resource authorization and branch stamps.
- [ ] T145 [P] [US2] Validate inventory items and exact order-line membership before mutations in `src/app/api/purchase-orders/[id]/items/route.ts` and `src/app/api/purchase-orders/[id]/items/[itemId]/route.ts`.
- [ ] T146 [P] [US2] Validate all submitted receipt quantities against the locked purchase order and its authoritative lines, supplier, warehouse and items in `src/app/api/purchase-orders/[id]/receive/route.ts` before receipt creation or stock updates.
- [ ] T147 [P] [US2] Validate locked purchase-order relationships, received quantities, source-line membership, cost center and effective warehouse in `src/app/api/purchase-orders/[id]/create-invoice/route.ts` before creating a purchase invoice.
- [ ] T148 [P] [US2] Validate applicable submitted order relationships in `src/app/api/purchase-orders/bulk-action/route.ts`, preserving established primary-target classifications and existing bulk transaction boundaries.
- [ ] T149 [P] [US2] Validate supplier, warehouse, cost center, preferred supplier and item relationships in `src/app/api/purchase-requisitions/route.ts`, `src/app/api/purchase-requisitions/[id]/route.ts` and `src/app/api/purchase-requisitions/[id]/items/route.ts`, preserving company-only permissions where applicable.
- [ ] T150 [P] [US2] Validate the locked requisition, consumed lines, selected supplier, warehouse and inventory relationships in `src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts` before purchase-order creation and source updates.
- [ ] T151 [P] [US2] Validate supplier, requisition, item and applicable conversion relationships in `src/app/api/supplier-quotations/route.ts`, `src/app/api/supplier-quotations/[id]/route.ts` and `src/app/api/supplier-quotations/[id]/items/route.ts`, preserving existing authorization and quotation status rules.
- [ ] T152 [P] [US2] Validate the locked quotation, supplier, warehouse, source lines, inventory and existing conversion relationships in `src/app/api/supplier-quotations/[id]/convert-to-po/route.ts` before creating or linking a purchase order.
- [ ] T153 [P] [US2] Validate receipt, purchase-order, source-line, warehouse, supplier and consumed inventory membership in DELETE `src/app/api/purchase-receipts/[id]/route.ts` before reversal, following `data-model.md` §4 purchase-receipt and purchase-order agreements.
- [ ] T154 [P] [US2] Integrate applicable attachment membership in `src/lib/api/attachment-handler.ts` for `src/app/api/purchases/[id]/attachments/route.ts`, `src/app/api/purchase-orders/[id]/attachments/route.ts`, `src/app/api/purchase-requisitions/[id]/attachments/route.ts` and `src/app/api/supplier-quotations/[id]/attachments/route.ts`, retaining document authorization and storage privacy.
- [ ] T155 [US2] Record the GET-only collection in `src/app/api/purchase-receipts/route.ts` and classify the actual receipt producers, approval, rejection and submission operations in `src/app/api/purchase-requisitions/[id]/approve/route.ts`, `src/app/api/purchase-requisitions/[id]/reject/route.ts` and `src/app/api/purchase-requisitions/[id]/submit/route.ts` in `specs/007-tenant-scoped-references/acceptance-inventory.md`, validating consumed relationships wherever applicable.

### Slice 4 Verification and PR Boundary

- [ ] T156 [US3] Run the slice 4 suites with `src/lib/db/test-support/tenant-reference-equivalence.ts`, confirming identical public refusals and unchanged source links, quantities, receipts, payments, balances, drawer totals, ledgers and notifications. Record results in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [ ] T157 [US2] Run all mandatory gates and the heavy-tier review sequence in `docs/pospay/PIPELINE.md` for the sales and purchasing PR, retaining existing money and authorized cross-branch regression coverage and recording exact tested commit and CI evidence in `specs/007-tenant-scoped-references/acceptance-inventory.md`.

**Checkpoint**: Sales, purchasing and procurement operations enforce the shared reference contract without changing authorized financial or stock behavior.

---

## Phase 7: Slice 5 — Remaining Document Producers (Priority: P1)

**Stories**: US2 and US3.

**Goal**: Complete the operation inventory and apply the shared validator to remaining dealership workflows, document associations, files, layaways, restaurant operations, imports and other applicable producers.

**Independent Test**: Each remaining applicable family accepts authorized relationships, produces equivalent generic refusals for unavailable references and preserves its existing transaction boundary. Independent import rows retain their individual outcomes.

**PR boundary**: Include the remaining confirmed producers, consolidation of the existing vehicle-import validator and final operation coverage. Exclude historical remediation, production cleanup and unrelated behavioral changes.

### Tests for Slice 5 — Write First and Verify Failure

- [ ] T158 [P] [US2] Add the two-tenant matrix for vehicle-import creation and updates, including inventory warehouse scope, supplier ownership, purchase-order branch, permitted nulls and genuine import-tax errors in `src/app/api/__tests__/tenant-refs-vehicle-imports.pglite.test.ts`.
- [ ] T159 [P] [US2] Add the two-tenant matrix for dealership inventory, sales, test drives, trade-ins, dealers, allocations, payments and applicable vehicle associations in `src/app/api/__tests__/tenant-refs-dealership.pglite.test.ts`.
- [ ] T160 [P] [US2] Add the two-tenant matrix for comments, recognized document types, parent membership, file uploads, folders, collections, copies and bulk associations in `src/app/api/__tests__/tenant-refs-document-associations.pglite.test.ts`, including unavailable parents under company scope and zero rejected storage effects.
- [ ] T161 [P] [US2] Add the two-tenant matrix for layaway creation, updates, payments, completion and forfeiture in `src/app/api/__tests__/tenant-refs-layaways.pglite.test.ts`, preserving company-only operations and unchanged financial effects on refusal.
- [ ] T162 [P] [US2] Add the two-tenant matrix for restaurant orders, order items, kitchen relationships, linked sales, tables, shifts and applicable recipe dependencies in `src/app/api/__tests__/tenant-refs-restaurant.pglite.test.ts`.
- [ ] T163 [P] [US2] Add authorized, foreign, missing and mixed-row import cases in `src/app/api/__tests__/tenant-refs-import-execute.pglite.test.ts`, exercising `src/lib/import-export/run-import-job.ts` through its real persistence boundary and verifying independent row outcomes and generic error presentation.
- [ ] T164 [P] [US3] Add shared dealership, polymorphic document, file-parent and remaining reference-kind tests in `src/lib/validation/__tests__/tenant-references-producers.pglite.test.ts`, including query-count assertions and company-scope existence checks. Apply the equivalence helper to each applicable HTTP family.
- [ ] T165 [US2] Reconcile every remaining applicable operation against `specs/007-tenant-scoped-references/acceptance-inventory.md`, assigning its exact production and PGlite test paths, reference set and scope before implementation.
- [ ] T166 [US2] Add independent two-tenant cases for additional confirmed producers in `src/app/api/__tests__/tenant-refs-remaining-producers.pglite.test.ts`, grouped by route family and HTTP method, with separate fixture state and acceptance evidence per family.
- [ ] T167 [US2] Execute all slice 5 suites against unchanged handlers and record failing business assertions, preserved compliant behavior and slice-specific analysis results in `specs/007-tenant-scoped-references/acceptance-inventory.md` before production changes.

### Implementation for Slice 5

- [ ] T168 [US2] Extend `src/lib/validation/tenant-references.ts` for actual slice 5 callers under `data-model.md` §4. Preserve company-only dealer and layaway rules. Check `vehicle_inventory.tenant_id`, `vehicle_inventory.warehouse_id`, `vehicle_imports.tenant_id`, `vehicle_imports.vehicle_inventory_id`, `vehicle_imports.supplier_id`, `vehicle_imports.purchase_order_id`, `test_drives.tenant_id`, `test_drives.vehicle_inventory_id`, `test_drives.customer_id`, `test_drives.salesperson_id`, `trade_in_vehicles.tenant_id`, `trade_in_vehicles.sale_id`, `trade_in_vehicles.added_to_inventory_id`, `dealers.tenant_id`, `dealers.warehouse_id`, `document_comments.tenant_id`, `document_comments.document_type`, `document_comments.document_id`, `activity_logs.tenant_id`, `activity_logs.entity_type`, `activity_logs.entity_id`, `restaurant_orders.tenant_id`, `restaurant_orders.branch_id`, `kitchen_orders.tenant_id`, `kitchen_orders.restaurant_order_id`, `layaways.tenant_id`, `layaways.customer_id`.
- [ ] T169 [US2] Consolidate the lookup policy of `verifyVehicleImportReferences` from `src/lib/dealership/vehicle-imports-server.ts` into `src/lib/validation/tenant-references.ts` following `specs/007-tenant-scoped-references/research.md` R5, preserving genuine import-tax errors, amount derivation and currency rules.
- [ ] T170 [US2] Integrate the shared validator in POST `src/app/api/vehicle-imports/route.ts` and PUT `src/app/api/vehicle-imports/[id]/route.ts` for `vehicleInventoryId`, `supplierId` and `purchaseOrderId`, retaining explicit clears and existing warehouse/branch classifications. Remove duplicated lookup logic from `src/lib/dealership/vehicle-imports-server.ts` once both callers migrate.
- [ ] T171 [P] [US2] Validate warehouse and consumed sale relationships in `src/app/api/vehicle-inventory/route.ts` and `src/app/api/vehicle-inventory/[id]/route.ts`, preserving global make/model catalogue rules.
- [ ] T172 [P] [US2] Validate applicable customer, inventory vehicle, salesperson, financing option, warehouse and sale references in `src/app/api/vehicle-sales/route.ts` and `src/app/api/vehicle-sales/[id]/route.ts` before creating or changing related business documents.
- [ ] T173 [P] [US2] Validate customer, inventory vehicle, salesperson and applicable catalogue relationships in `src/app/api/test-drives/route.ts` and `src/app/api/test-drives/[id]/route.ts`, preserving existing operation permissions.
- [ ] T174 [P] [US2] Validate applicable related sales, warehouse and inventory vehicle references in `src/app/api/trade-ins/route.ts` and `src/app/api/trade-ins/[id]/route.ts`, preserving existing trade-in and inventory conversion rules.
- [ ] T175 [P] [US2] Validate applicable warehouse, dealer, allocation, inventory vehicle and sale relationships in `src/app/api/dealers/route.ts`, `src/app/api/dealers/[id]/route.ts`, `src/app/api/dealer-allocations/route.ts`, `src/app/api/dealer-allocations/[id]/route.ts`, `src/app/api/dealer-payments/route.ts`, `src/app/api/dealer-payments/[id]/route.ts` and `src/app/api/dealer-payments/[id]/confirm/route.ts`, retaining company-only classifications.
- [ ] T176 [P] [US2] Validate applicable vehicle, import, dealer and supplier associations in `src/app/api/vehicle-documents/route.ts`, `src/app/api/vehicle-documents/[id]/route.ts`, `src/app/api/vehicle-expenses/route.ts` and `src/app/api/vehicle-expenses/[id]/route.ts`.
- [ ] T177 [P] [US2] Validate consumed inventory vehicle, sale and applicable catalogue relationships in `src/app/api/vehicle-inspections/route.ts`, `src/app/api/vehicle-inspections/[id]/route.ts`, `src/app/api/vehicle-warranties/route.ts` and `src/app/api/vehicle-warranties/[id]/route.ts`.
- [ ] T178 [P] [US2] Validate recognized document type, actual parent existence, tenant ownership and effective scope in POST `src/app/api/comments/route.ts` and consumed comment-parent relationships in DELETE `src/app/api/comments/[id]/route.ts`, following `data-model.md` §4 `document_comments.document_id`.
- [ ] T179 [P] [US2] Validate supplied attachment targets, folders, collections and applicable existing file associations in `src/app/api/files/route.ts`, `src/app/api/files/[id]/route.ts` and `src/app/api/files/folder/route.ts` before storage or dependent writes, retaining existing attachment privacy and document-scope semantics.
- [ ] T180 [P] [US2] Validate complete source-file and target-folder sets in `src/app/api/files/bulk/route.ts`, `src/app/api/files/bulk-copy/route.ts`, `src/app/api/files/[id]/versions/route.ts` and `src/app/api/collections/[id]/files/route.ts`, preserving existing non-widening rules and operation boundaries.
- [ ] T181 [P] [US2] Validate applicable customer, item, cost center, tax-template and consumed payment relationships in `src/app/api/layaways/route.ts`, `src/app/api/layaways/[id]/route.ts`, `src/app/api/layaways/[id]/payments/route.ts` and `src/app/api/layaways/[id]/forfeit/route.ts`, preserving company-only access and existing money rules.
- [ ] T182 [P] [US2] Validate the locked layaway, customer, effective warehouse, carried lines and consumed sale relationships in `src/app/api/layaways/[id]/complete/route.ts` before creating the sale, stock movements or financial effects.
- [ ] T183 [P] [US2] Validate customer, table, shift, warehouse, linked sale and consumed order relationships in `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`, preserving existing branch ownership and invoicing rules.
- [ ] T184 [P] [US2] Validate order, item and kitchen-order parent membership in `src/app/api/restaurant-orders/[id]/items/route.ts`, `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`, `src/app/api/kitchen-orders/[id]/route.ts` and `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`, including `data-model.md` §4 kitchen-order membership.
- [ ] T185 [P] [US2] Validate applicable table, customer, server, recipe and ingredient relationships in `src/app/api/reservations/route.ts`, `src/app/api/reservations/[id]/route.ts`, `src/app/api/restaurant-tables/[id]/assign-server/route.ts`, `src/app/api/restaurant-tables/merge/route.ts`, `src/app/api/restaurant-tables/merge/[id]/route.ts`, `src/app/api/recipes/route.ts`, `src/app/api/recipes/[id]/route.ts`, `src/app/api/recipes/[id]/ingredients/route.ts` and `src/app/api/recipes/[id]/ingredients/[ingredientId]/route.ts`.
- [ ] T186 [P] [US2] Preserve authenticated company authorization in `src/app/api/import/execute/route.ts` and validate resolved tenant-owned relationships inside the actual persistence transactions in `src/lib/import-export/run-import-job.ts`, retaining the authenticated actor context, independent row outcomes, existing job lifecycle and generic row-level reference errors.
- [ ] T187 [US2] Record GET `src/app/api/document-activity/route.ts` as a read-only disposition in `specs/007-tenant-scoped-references/acceptance-inventory.md`. Trace `data-model.md` §4 `activity_logs.tenant_id`, `activity_logs.entity_type` and applicable non-null `activity_logs.entity_id` to the actual writers. Keep `document_comments.document_type` and `document_comments.document_id` separate.
- [ ] T188 [US2] Complete the remaining confirmed relationship writers identified by T165 in their exact inventory-listed source files, including applicable accounting, payment, commission, payroll, notification, setup and other business producers. Pair each implementation with its method-specific coverage in `src/app/api/__tests__/tenant-refs-remaining-producers.pglite.test.ts` and update `specs/007-tenant-scoped-references/acceptance-inventory.md` with the final disposition.

### Slice 5 Verification and PR Boundary

- [ ] T189 [US3] Run all slice 5 family suites and existing `src/app/api/__tests__/vehicle-imports-put-nulls.pglite.test.ts`, `src/app/api/__tests__/vehicle-imports-gcc-customs.pglite.test.ts`, `src/lib/import-export/__tests__/item-kind-import.pglite.test.ts` and `src/lib/import-export/__tests__/run-import-job-catalog.pglite.test.ts`. Record exact response and persistence evidence in `specs/007-tenant-scoped-references/acceptance-inventory.md`.
- [ ] T190 [US2] Begin final slice 5 review only after T189 and T191–T199 pass. Confirm every operation has evidence or an exclusion in `specs/007-tenant-scoped-references/acceptance-inventory.md`. Use T199's passing results for the same commit, then complete heavy-tier review, debate, findings disposition, GitHub Codex review and CI under `docs/pospay/PIPELINE.md`. Repeat affected checks and T199 after fixes.

**Checkpoint**: Every confirmed producer has a recorded disposition and applicable two-tenant acceptance evidence. Independent import rows retain their existing outcomes. The shared validator is the single reference policy.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Run T191–T199 inside the slice 5 PR after T189 and before T190 review. Reserve T200 for closure after all five PRs have complete evidence.

- [ ] T191 [P] Reconcile every applicable API method against `specs/007-tenant-scoped-references/acceptance-inventory.md`, `specs/007-tenant-scoped-references/spec.md` Appendix A and `specs/007-tenant-scoped-references/plan.md`, eliminating unclassified operations and documenting reasons for every exclusion.
- [ ] T192 [P] Verify the final shared validator in `src/lib/validation/tenant-references.ts` retains typed server-defined kinds, explicit ownership on every participating table, correct scope derivation, deterministic locks, no broad scope fallback and no duplicated route-specific availability policy.
- [ ] T193 [P] Complete cross-family batching and transaction-stability evidence in `src/lib/validation/__tests__/tenant-references.pglite.test.ts`, including large estimate line sets, repeated IDs, distinct parents, mixed tables and attachment source resolution by document type.
- [ ] T194 [P] Verify public contract and localization regressions in `src/app/api/__tests__/tenant-refs-error-contract.pglite.test.ts`, `src/lib/errors/__tests__/error-contract.test.ts`, `messages/ar/errors.json` and `messages/en/errors.json`, retaining the existing generic catalogue code and legacy message.
- [ ] T195 [P] Verify Station 2.6 read-side protections in `src/lib/notifications/templates/renderer.ts` and `src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts`, confirming zero foreign vehicle, plate, VIN, customer or insurance details in covered notification scenarios.
- [ ] T196 Review applicable reference collection and nullable-field handling against `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/common.ts`, `src/lib/validation/schemas/work-orders.ts` and `src/lib/validation/schemas/insurance.ts`, confirming existing schema-specific clears, omission semantics and malformed-input behavior remain intact.
- [ ] T197 Run the complete validation procedure in `specs/007-tenant-scoped-references/quickstart.md` and every additional family suite listed in `specs/007-tenant-scoped-references/acceptance-inventory.md`, retaining existing financial, hierarchy, scope, attachment and notification regression guarantees.
- [ ] T198 Verify the cumulative changes against `src/lib/db/schema.ts`, `drizzle/meta/_journal.json` and `.specify/memory/constitution.md`, confirming no schema migration, historical rewrite, cleanup, deployment change, UI change or financial policy change entered Ticket A.
- [ ] T199 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` under `docs/pospay/PIPELINE.md`, recording the exact tested commit, all results and independent reruns of any load-only failures.
- [ ] T200 Once T190 is complete and all five PRs have review and CI evidence, finalize the SC-001 through SC-011 closure matrix in `specs/007-tenant-scoped-references/acceptance-inventory.md` with operation counts, passing test evidence, exclusion reasons, five PR references, review dispositions and CI results. Submit the completed evidence to the PM for Ticket A closure.

**Checkpoint**: Ticket A closes only when all five slices satisfy the applicable acceptance criteria, every operation is classified and all required evidence is complete.

---

## Dependencies & Execution Order

### Phase Dependencies

| Phase | Depends on | Delivery boundary |
|---|---|---|
| Phase 1 — Setup | Existing design artifacts | Shared planning and inventory |
| Phase 2 — Foundation | Phase 1 and clean applicable analysis | Included in slice 1 |
| Phase 3 — Slice 1 | Phase 2 | Independently shippable MVP |
| Phase 4 — Slice 2 | Shared foundation and PM-approved sequence after slice 1 | Master-data PR |
| Phase 5 — Slice 3 | Shared foundation and PM-approved sequence after slice 2 | Inventory and branches PR |
| Phase 6 — Slice 4 | Shared foundation and PM-approved sequence after slice 3 | Sales and purchasing PR |
| Phase 7 — Slice 5 | Shared foundation and PM-approved sequence after slice 4 | T158–T189, then Phase 8 checks before T190 review |
| Phase 8 — Polish | T191–T199 follow T189. T200 follows T190 and complete five-PR evidence | Final gates within slice 5, then Ticket A closure |

### User Story Dependencies

- **US1 (P1)** depends on the shared foundation. It can be accepted and shipped before the remaining route families.
- **US2 (P1)** uses the same shared validator throughout slices 1–5. Each family has independent acceptance evidence.
- **US3 (P2)** begins with the foundational mapper and equivalence helper. Its applicable assertions are mandatory in every slice.
- Later slices extend shared kinds only when their production callers are introduced.
- The PM-approved order governs PR delivery. Later-slice analysis and test preparation may proceed independently when their files and fixtures do not conflict.
- No later-slice implementation or analysis result is a prerequisite for an otherwise clean slice 1 MVP.

### Within Each Slice

1. Confirm the applicable operation inventory and resolve slice-specific `/speckit-analyze` findings.
2. Have an independent test writer create the two-tenant regression and acceptance cases.
3. Execute tests against unchanged handlers and record genuine failing assertions before corrections.
4. Extend shared validator kinds required by the slice.
5. Integrate route handlers, preserving transaction boundaries and established domain checks.
6. Rerun the failing tests and existing regressions.
7. Complete method-level acceptance evidence and contract comparisons.
8. Run mandatory gates, review, debate, fixes, GitHub Codex review and CI.
9. Obtain PM-coordinated merge after the applicable gates pass.

### Sequential File Ownership

The following files require serialized changes across tasks and slices.

- `src/lib/validation/tenant-references.ts`
- `specs/007-tenant-scoped-references/acceptance-inventory.md`
- `src/lib/validation/__tests__/tenant-references.pglite.test.ts`
- `src/app/api/__tests__/tenant-refs-work-orders.pglite.test.ts`
- `src/app/api/work-orders/[id]/route.ts`
- `src/app/api/appointments/[id]/route.ts`
- `src/lib/dealership/vehicle-imports-server.ts`

Tasks sharing one of these files must wait for the preceding task affecting that file.

---

## Parallel Execution Examples

### Shared Foundation

After setup, the following tasks can run concurrently.

| Task | File |
|---|---|
| T007 | `src/lib/db/test-support/tenant-reference-fixtures.ts` |
| T008 | `src/lib/db/test-support/tenant-reference-equivalence.ts` |
| T009 | `src/lib/validation/__tests__/tenant-references.test.ts` |
| T010 | `src/lib/validation/__tests__/tenant-reference-errors.test.ts` |

Complete T011–T014 before the sequential shared implementation in T015–T024.

### Slice 1 — US1 and US3

After the foundation, run T027–T031 concurrently.

After T037 establishes the failing regression, separate route files allow concurrent implementation.

| Group | Tasks |
|---|---|
| Direct work-order handlers | T038, T039, T040, T041, T042 |
| Inspection handlers | T045–T049 |
| Estimate handlers | T050–T059 |
| Appointment handlers | T060, T061 |

T043 and T044 follow T039 sequentially. T062 and T063 follow T061 sequentially.

### Slice 2 — US2 and US3

- Parallel family tests comprise T070–T075.
- Complete T076 and T077 before route integration.
- T078–T093 can run concurrently against their separate files.
- T094–T096 consolidate inventory and verification evidence.

### Slice 3 — US2 and US3

- Parallel family tests comprise T097–T102.
- Complete T103 and T104 before route integration.
- T105–T121 can run concurrently against their separate files.
- T122–T124 consolidate inventory and verification evidence.

### Slice 4 — US2 and US3

- Parallel family tests comprise T125–T130.
- Complete T131 and T132 before route integration.
- T133–T154 can run concurrently against their separate files.
- Coordinate the shared procurement attachment handler through T154.
- T155–T157 consolidate inventory and verification evidence.

### Slice 5 — US2 and US3

- Parallel family tests comprise T158–T164.
- Complete inventory reconciliation and failing-first verification in T165–T167.
- Serialize shared-kind extension and vehicle-import consolidation in T168–T170.
- T171–T186 can run concurrently against their separate files.
- Complete T187–T189, then T191–T199, then T190 review. Finish with T200 after all evidence is available.

---

## Implementation Strategy

### MVP First — Slice 1

1. Complete setup and the applicable clean analysis.
2. Complete the shared validator, mapper, fixtures and foundational tests.
3. Demonstrate WSR-012 against the original handlers.
4. Integrate all 22 slice 1 write-capable route files.
5. Verify both conversion paths, child membership, financial rollback, notification isolation and byte-identical refusals.
6. **STOP and VALIDATE** the standalone MVP.
7. Complete the heavy-tier delivery gates and submit slice 1 for PM-coordinated merge.

### Incremental Delivery

| PR | Scope | Required evidence |
|---|---|---|
| Slice 1 | Foundation, work orders, inspections, insurance estimates and appointments | WSR-012 before/after regression, conversions, rollback, error equivalence and renderer isolation |
| Slice 2 | Master data and catalogue administration | Tenant-wide sharing, parent membership, permitted clears and catalogue classifications |
| Slice 3 | Inventory, branches, assignments, POS profiles and shifts | Scope derivation, authorized cross-branch actions, stock and hierarchy preservation |
| Slice 4 | Sales, purchasing and procurement | Source membership, financial and inventory rollback, authorized returns and payment behavior |
| Slice 5 | Remaining producers and final inventory | Vehicle-import consolidation, file/document associations, independent import outcomes and complete classification |

### Mandatory Gates for Each PR

Run from the repository root before review.

```powershell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Required outcomes:

- TypeScript passes.
- ESLint reports zero errors.
- Migration validation passes.
- Jest passes without weakened, skipped or deleted coverage.
- Any load-only failure passes independently and is disclosed in the PR.
- The exact tested commit and relevant acceptance evidence are recorded.

Follow `.specify/memory/constitution.md` Principles III and VII and the current dated routing in `docs/pospay/PIPELINE.md`.

- The test writer is independent of the implementer.
- The reviewer belongs to a different model family from the implementer and operates read-only.
- Each heavy-tier PR receives first review, debate and GitHub Codex review.
- Local review is limited to three rounds unless the owner authorizes an extension.
- Rerun mandatory gates after fixes.
- Implementers never commit or push. The lead reviews the diff, commits and pushes only to `pospay`.
- The PM coordinates merge order and merges after applicable review and CI gates pass.
- Preserve the independent post-merge read-only operations check.

---

## Acceptance and Closure

| Success criterion | Required evidence |
|---|---|
| SC-001 | All applicable operations refuse foreign-tenant references |
| SC-002 | Missing and foreign references produce identical public results within each supported representation |
| SC-003 | No new cross-tenant relationships persist in covered workflows |
| SC-004 | Every applicable out-of-scope relationship is refused under the generic disclosure contract |
| SC-005 | Authorized same-tenant scenarios retain existing successful behavior |
| SC-006 | Rejected operations leave no partial business or external effects |
| SC-007 | Every applicable family has passing two-tenant persistence evidence |
| SC-008 | Every work-order reference category and both indirect creation paths have regression coverage |
| SC-009 | Covered notifications contain no foreign customer, vehicle or insurance information |
| SC-010 | No applicable operation remains unclassified and every exclusion has a reason |
| SC-011 | Both supported public error representations pass equivalence checks for every applicable family |

## Notes

- Total planned tasks: **200**.
- Setup and foundation: T001–T026.
- Slice 1 MVP: T027–T069.
- Slice 2: T070–T096.
- Slice 3: T097–T124.
- Slice 4: T125–T157.
- Slice 5: T158–T190.
- Polish and closure: T191–T200.
- All checkboxes represent pending implementation or verification work.
- The five dated PM decisions in `spec.md` govern any earlier provisional wording.
- Preserve existing Station 2.6 notification protections throughout delivery.
- No historical data repair, migration, production cleanup, deployment or UI change is included.
- Ticket A remains open until all five slices meet SC-001 through SC-011 and the PM accepts the completed operation inventory.
