# Implementation Plan: Tenant-Scoped References on Writes

**Branch**: `claude/ticket-a-tenant-refs` | **Date**: 2026-12-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/007-tenant-scoped-references/spec.md`

**Constitution**: 1.1.0

**Planning baseline**: `0f5e9aad`, verified against checkout `f529fb56ed3e6f75855feefa00c1fabdeab8dd77`.

## Summary

Prevent business operations from storing or using unavailable tenant-owned
references. Introduce one shared, transaction-bound reference validator in
`src/lib/validation/tenant-references.ts`. Collect the relationships required by
each operation, batch their validation by table, enforce explicit tenant ownership
and effective branch scope, and reject the entire affected operation when a
required relationship is unavailable.

Use the existing Station 2.6 error contract to return HTTP 400
`VALIDATION_FAILED` with a generic message. Preserve authentication,
operation-level authorization, primary-resource lookup, hierarchy rules,
optimistic locking and business validation.

Deliver Ticket A in five heavy-tier PRs. Slice 1 addresses the reported
work-order defect and both indirect creation paths first. Every slice reuses
the same validator and supplies two-tenant persistence evidence.

The five decisions in `spec.md` under Clarifications (2026-12-12) govern all slices.

## Technical Context

**Language/Version**: TypeScript 5, Node.js 24 in CI.

**Primary Dependencies**: Next.js 16.4.x App Router, React 19.2.3, Drizzle ORM
0.45.x, existing Zod validation and NextAuth session handling.

**Storage**: PostgreSQL 18 with the existing tenant transaction context,
row-level security and Drizzle schema. No schema migration expected.

**Testing**: Jest 30, ts-jest, PGlite 0.5.16, existing migration replay and
tenant pool test support. Local throwaway PostgreSQL only for a real concurrency
race that PGlite cannot reproduce.

**Target Platform**: Existing POSPAY_NEW server-side Next.js API routes.

**Project Type**: Multi-tenant web application and API in one repository.

**Performance Goals**: One batched availability query per participating
reference table for each independent validation set. Query count must remain
independent of the number of repeated references and document lines. Avoid
per-line availability queries. Preserve existing business calculations and
their separate query requirements.

**Constraints**:

- Use the authenticated tenant transaction and the original session object.
- Retain explicit tenant predicates in validation and subsequent tenant reads
  and writes, including joined tables.
- Preserve effective company, activity and branch permissions.
- Do not elevate the caller's scope to perform ordinary reference validation.
- Validate references before their first business use and keep them valid
  through transaction completion.
- Preserve existing document atomicity and independent import-row outcomes.
- Do not expose reference identifiers, ownership, branch information or
  database diagnostics in reference refusals.
- Preserve Station 2.6 notification renderer protections.
- No historical cleanup, production changes, UI changes or financial policy
  changes.

**Scale/Scope**: Five delivery slices. Slice 1 covers 22 write-capable route
files across work orders, insurance estimates and appointments. The remaining
slices complete and reconcile the operation inventory in `spec.md:180-221`.

Dependency evidence is in `package.json:33-35,57,63-69,88,110-116` and
`.github/workflows/ci.yml:60-62`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Before Phase 0 | After Phase 1 | Design obligation and evidence required |
|---|---|---|---|
| I. Tenant Isolation | PASS | PASS, implementation evidence pending | All reference checks run inside tenant transactions with explicit ownership and applicable scope predicates. Every affected family requires two-tenant PGlite tests. No privileged lookup by ID alone. |
| II. Money Correctness | PASS | PASS, regression evidence pending | Preserve existing currency, rounding, totals, shift, drawer, credit and ledger rules. Validate before tax calculation, reservation, invoicing or reversal uses a reference. Run the existing money suites. |
| III. Test-Backed Delivery | PASS | PASS, execution pending | Record a failing regression before correcting WSR-012. Use migrated PGlite and real persistence. Run all four mandatory gates before review. Preserve existing regression guarantees. |
| IV. Migration Discipline | PASS | PASS | Existing ownership, branch and parent columns provide the required data. No migration, journal change, historical correction or loose SQL. Reassess through the PM only if implementation establishes an independent schema requirement. |
| V. Arabic-First, Responsive UI | PASS | PASS | No screen changes. Reuse the existing localized validation code and legacy message. No new component or responsive layout work. |
| VI. Production and Secret Safety | PASS | PASS | Use isolated local fixtures. No production access or environment changes. Lead commits and pushes only to `pospay`. Preserve the post-merge read-only operations check. |
| VII. Spec-Driven Delivery | PASS | PASS, delivery gates pending | All five PM clarifications are recorded. One shared module with immediate callers, five scoped heavy PRs, independent test authorship, cross-family review, debate and GitHub review. |

**Pre-research result**: PASS. The product decisions required for planning are
settled in `spec.md:15-19`.

**Post-design result**: Design check passed. `tasks.md` exists and initial
analysis identified findings. A clean applicable analysis, implementation,
tests, review and CI remain delivery gates.

**Mandatory delivery controls**:

1. Reconcile `tasks.md` and rerun `/speckit-analyze` for the applicable slice.
   Slice 1 may proceed once its own analysis is clean.
2. Obtain the plan critique required by `docs/pospay/PIPELINE.md:15-16`.
3. Follow the current implementation and independent test-writer routing in
   `docs/pospay/PIPELINE.md`, including its dated overrides.
4. The lead runs the four mandatory gates from Constitution III, lines 63-65.
5. Heavy-tier review requires a reviewer outside the implementer's model
   family, a debate round and the GitHub Codex bot. Apply Constitution VII,
   lines 107-112, including the three-local-round limit unless extended by
   the owner.
6. The lead commits. The PM coordinates merge order and merges after the
   applicable review and CI gates pass.

## Project Structure

### Documentation (this feature)

```text
specs/007-tenant-scoped-references/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── reference-validation.md
└── tasks.md                         # Five-slice implementation checklist
```

### Source Code (repository root)

```text
src/
├── lib/
│   ├── validation/
│   │   ├── tenant-references.ts      # New shared validator and refusal mapper
│   │   ├── helpers.ts                # Existing request parsing
│   │   ├── schemas/
│   │   │   ├── common.ts
│   │   │   ├── work-orders.ts
│   │   │   └── insurance.ts
│   │   └── __tests__/
│   │       └── tenant-references.pglite.test.ts
│   ├── db/
│   │   ├── schema.ts
│   │   ├── tenant-context.ts
│   │   ├── with-auth-tenant.ts
│   │   └── test-support/replay-migrations.ts
│   ├── branches/
│   │   ├── scope.ts
│   │   ├── writers.ts
│   │   ├── service.ts
│   │   └── document-scope.ts
│   ├── errors/
│   │   ├── catalogue.ts
│   │   ├── contract.ts
│   │   ├── response.ts
│   │   ├── message-keys.ts
│   │   └── resolve.ts
│   ├── files/attachment-access.ts
│   ├── dealership/vehicle-imports-server.ts
│   └── notifications/templates/
│       ├── renderer.ts
│       └── __tests__/renderer.tenant.pglite.test.ts
└── app/api/
    ├── work-orders/
    ├── insurance-estimates/
    ├── appointments/
    └── __tests__/
        ├── tenant-refs-work-orders.pglite.test.ts
        ├── tenant-refs-inspections.pglite.test.ts
        ├── tenant-refs-estimates.pglite.test.ts
        ├── tenant-refs-appointments.pglite.test.ts
        └── tenant-refs-error-contract.pglite.test.ts
```

**Structure Decision**: Keep availability policy in one server-side module.
Routes retain responsibility for extracting the relationships accepted by their
schemas and determining which historical relationships the operation consumes.
The validator owns table selection, ownership, scope, parent membership,
batching and the common refusal. Existing business helpers retain their domain
responsibilities.

The listed `tenant-refs-*` tests and `tenant-references.ts` are proposed files.
Existing infrastructure remains in place.

### Shared implementation design

#### 1. Request context

Obtain `session.user.tenantId` and `scopeOf(session)` inside `withTenant`,
`withTenantTransaction`, `withAuthTenant` or `withAuthTenantTransaction`.

Relevant implementation:

- `src/lib/db/with-auth-tenant.ts:26-35,55-71`
- `src/lib/db/tenant-context.ts:109-129,144-155,236-260`
- `src/lib/branches/scope.ts:16-25,48-90,231-275`

The request scope already incorporates activity grants and direct branch
assignments. A missing scope remains an internal context failure. An empty
scoped grant set provides no branch access. Never default a missing request
scope to `COMPANY_SCOPE`.

#### 2. Reference collection and validation

Provide the following API in `src/lib/validation/tenant-references.ts`.

```typescript
assertReferencesAvailable(
  tx: ReferenceDb,
  session: TenantSessionContext,
  refs: readonly TenantReference[],
): Promise<void>
```

Use a discriminated union of supported reference kinds. A child kind carries
its required parent identifier. The caller cannot supply table names, columns,
tenant IDs, branch grants or arbitrary SQL predicates.

The module must:

1. Normalize accepted UUIDs and deduplicate physical lookups.
2. Preserve each distinct parent and relationship requirement.
3. Group references by table and obtain matching rows with `inArray`.
4. Apply tenant ownership to every tenant-owned table and every ownership join.
5. Apply `branchFilter`, `warehouseBranchFilter` or the appropriate existing
   document/attachment resolution semantics.
6. Compare every requested relationship against the available set.
7. Throw one `ReferenceUnavailableError` when any requirement is unmet.
8. Expose one mapper using `errorResponse` for that error.

Use a transaction-compatible subset of Drizzle's query API so both tenant
handles and nested transaction handles are accepted without unsafe casts.

#### 3. Order of execution and atomicity

- Preserve existing request parsing, authentication, permissions, quota and
  primary-resource checks.
- Lock the existing document when its state or relationships determine the
  operation. Establish operation-level scope before inspecting its children.
- Validate supplied relationship IDs before resolving their business data.
- Validate existing relationship IDs when consumed by conversion, invoicing,
  cancellation, notification, snapshotting or another dependent operation.
- Reuse locked, explicitly tenant-filtered rows throughout the transaction.
- Keep existing hierarchy and active-resource checks, including branch-stamp
  agreement and permitted cross-branch operations.
- Perform dependent writes only after availability succeeds.
- Throw through the transaction boundary on refusal. Translate the error in
  the outer route catch or promise rejection handler.
- Avoid external storage writes, broadcasts and notification dispatch before
  successful reference validation. Defer irreversible external effects until
  the relevant transaction succeeds.

`withTenant` already supplies a Drizzle transaction. Nested transactions use
savepoints as documented in `src/lib/db/tenant-context.ts:109-129`.

Use deterministic batched row locking for mutable referenced rows that must
remain valid through completion. Preserve existing stronger locks. Lock the
actual warehouse or parent when its relationship determines availability.
Avoid locking nullable outer-join sides. See `research.md` for the concurrency
decision.

#### 4. Updates and optional fields

- Omitted fields preserve their existing values.
- Validate every explicitly supplied non-null reference, including unchanged
  IDs.
- Preserve permitted explicit clears and each field's existing restrictions.
- Do not require unrelated historical relationships to be valid for an edit
  that neither changes nor uses them.
- Do not allow `confirmCustomerMismatch` to waive membership or scope.
- Do not add insurance or technician inputs to a route that does not accept
  them.

`src/lib/validation/helpers.ts:18-27,73-75` strips nulls by default.
`src/lib/validation/schemas/common.ts:19-22` defines `optionalUuid` as nullish.
Where an existing update supports an explicit clear, preserve that value
through parsing with the existing `keepNulls` option and compatible schemas.
Test unrelated optional inputs before enabling it for an entire update schema.

#### 5. Error integration

Use the exact public bodies in `contracts/reference-validation.md`.
Map the dedicated error before generic exception handling, hierarchy mapping
or catch blocks that expose `error.message`.

Keep the current 401, operation-level 403, primary-resource 404, hierarchy
409, malformed-input and domain-specific responses for their respective cases.

### Delivery slices

Each slice is one heavy-tier PR under this specification.

| Slice | Scope | Delivery condition |
|---|---|---|
| 1 | Work orders, insurance estimates and appointment conversions | Shared validator, reported regression, all direct and indirect work-order paths, error equivalence and rollback evidence |
| 2 | Master data | Customers, vehicles, items and their associations, suppliers, insurance companies and assessors, and catalogue/template relationships |
| 3 | Inventory and branches | Warehouses, activities, branches, assignments, inventory identifiers, stock operations, POS profiles and shifts |
| 4 | Sales and purchasing | Sales, held sales, sales orders, purchases, procurement, receipts, returns, payments and related conversions |
| 5 | Remaining document producers | Vehicle imports, dealership workflows, document associations, files, layaways, restaurant orders, imports and remaining applicable producers |

Slice 1 may proceed independently once its own analysis is clean. Later slices
extend the supported kinds only when a route consumes them.

Maintain an operation-level acceptance inventory alongside the implementation
tasks. For each route and method record each submitted and derived ID, its
identifier role and expected response per `contracts/reference-validation.md`
§4, ownership, scope, parent rule, test location, result and any exclusion reason.

### Slice 1 route inventory

All paths below are relative to `src/app/api/`. Line numbers refer to the
verified checkout. Every existing root document uses its established
primary-resource lookup and operation-level authorization. A supplied
relationship uses the common availability contract.

#### Work orders

| Route and verified lines | Reference obligations |
|---|---|
| `work-orders/route.ts` POST 259-357, 404-450 | `customerId`, `vehicleId`, `warehouseId`, `assignedTo`, `costCenterId`, `services[].serviceTypeId`, `parts[].itemId`. Validate before ownership confirmation, stock queries, counters and inserts. Validate the vehicle's stored customer before using it for a mismatch response. |
| `work-orders/[id]/route.ts` PUT 272-311, 331-429, 438-480 | Primary `id`. Supplied `customerId`, `vehicleId`, `warehouseId`, `assignedTo`, `costCenterId`. Validate the previous assignee when copied into assignment history. Preserve warehouse reassignment and stamp rules. |
| `work-orders/[id]/route.ts` PUT 391-403, 503-750, 836-848 | On applicable transitions validate consumed sale, payment, sale customer, warehouse, part items, linked appointments, linked estimates and estimate-line relationships. Validate effective customer and vehicle before notification use. `estimateAction` and `appointmentAction` are actions, not IDs. |
| `work-orders/[id]/route.ts` DELETE 909-976 | Primary `id`. Constrain linked inspections, appointments, estimates and converted estimate items to the same tenant and work order before dependent cleanup. No new body reference. |
| `work-orders/[id]/parts/route.ts` POST 270-345, 381-384 | Parent `id`, supplied inventory `itemId`, stored warehouse used for availability and existing part membership when merging quantities. |
| `work-orders/[id]/parts/route.ts` PUT 444-539, DELETE 595-633 | Parent `id`, body `partId` on PUT and query `partId` on DELETE. Require `work_order_parts.work_order_id = id`. Validate stored `itemId` and warehouse when consumed. |
| `work-orders/[id]/services/route.ts` POST 107-197 | Parent `id`, optional `serviceTypeId`, optional `technicianId`. Technician references `users`. |
| `work-orders/[id]/services/route.ts` PUT 255-339, DELETE 383-421 | Parent `id`, body `serviceId` on PUT, query `serviceId` on DELETE, supplied `technicianId` on PUT. Require service membership in the work order. |
| `work-orders/[id]/inspections/route.ts` POST 93-166, 186-230 | Parent `id`, stored `vehicleId`, vehicle type used for default selection, supplied or selected `templateId`, and checklist items copied from the selected template. Preserve permitted system templates. |
| `work-orders/[id]/inspections/[inspectionId]/route.ts` PUT 117-197, DELETE 241-310 | Parent `id`, `inspectionId` belonging to that work order. On deletion constrain dependent photos and attached files to the inspection. No replacement template in the PUT schema. |
| `work-orders/[id]/inspections/[inspectionId]/responses/route.ts` POST 85-175, 191-213 | Parent `id`, `inspectionId`, single `checklistItemId` or every `responses[].checklistItemId`. Require checklist membership through category and inspection template. Validate the complete batch before the first upsert. |
| `work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts` POST 86-144, PUT 172-232, DELETE 259-315 | Parent `id`, `inspectionId`, optional POST `diagramViewId`, PUT body `markId`, DELETE query `markId`. Check diagram availability through its vehicle type and damage-mark membership in the inspection. |
| `work-orders/[id]/inspections/[inspectionId]/photos/route.ts` POST 92-156, 209-234, DELETE 262-332 | Parent `id`, `inspectionId`, multipart `damageMarkId` and `responseId`, DELETE query `photoId`. Each child must belong to that inspection. Validate before storage. A new `fileId` is generated internally. Constrain an existing photo's file before deletion. |
| `work-orders/[id]/invoice/route.ts` POST 32-105, 233-248, 333-408, 444-489, 503-712 | Primary `id`, consumed work-order customer, warehouse, cost center, service types, part items and associated sale where used. Preserve shift resolution, serial/item/warehouse agreement and linked appointment handling. `reference` is payment text. The request accepts no `paymentId`, `saleId` or `warehouseId`. |

`src/lib/validation/schemas/work-orders.ts:28-79,82-122,168-225` confirms
the accepted fields.

Direct work-order creation does not accept `technicianId` inside
`services[]`. Neither the direct create nor update schema accepts
`insuranceCompanyId`, `assessorId` or `insuranceEstimateId`. Insurance
relationships enter through the estimate workflows and existing document
associations.

#### Insurance estimates

| Route and verified lines | Reference obligations |
|---|---|
| `insurance-estimates/route.ts` POST 148-184, 209-289, 318-367 | `customerId`, `vehicleId`, `warehouseId`, optional `insuranceCompanyId`, optional `assessorId`, `items[].serviceTypeId` and `items[].itemId`. Validate before document-tax calculation, vehicle mismatch disclosure and persistence. Preserve direct-estimate eligibility. |
| `insurance-estimates/[id]/route.ts` PUT 259-330, 340-405, 426-530, 619-632 | Primary `id`. Supplied `customerId`, `vehicleId`, `insuranceCompanyId`, `assessorId`. Use the stored warehouse for operation scope. Validate line items used by hold-stock changes and effective customer used by notifications. PUT does not accept a replacement warehouse. |
| `insurance-estimates/[id]/route.ts` DELETE 669-741 | Primary `id`, stored warehouse for scope, and tenant/estimate membership of dependent legacy attachments and lines. |
| `insurance-estimates/[id]/items/route.ts` POST 226-239, 362-390 | Parent estimate `id`, optional service catalogue `serviceTypeId` and inventory `itemId`, stored warehouse when used. |
| `insurance-estimates/[id]/items/route.ts` PUT 433-445, 597-605, DELETE 692-741 | Parent estimate `id`. PUT body `itemId` and DELETE query `itemId` identify the estimate line. Check its `estimateId`. Validate the line's stored inventory item when used. |
| `insurance-estimates/[id]/apply-template/route.ts` POST 32-97, 107-126 | Parent estimate `id`, tenant-owned `templateId`, every `itemsTemplate[].serviceTypeId` and `itemsTemplate[].itemId` copied from the template JSON. Validate the entire expansion before inserting lines. |
| `insurance-estimates/[id]/attachments/route.ts` POST 108-180, 242-256, DELETE 303-361 | Parent estimate `id`. POST accepts an uploaded file, category and description. Validate any existing attachment relationship consumed by deduplication. DELETE query `attachmentId` references `files.id` with type `estimate` and matching `attachedToId`. |
| `insurance-estimates/[id]/attachments/link/route.ts` POST 18-65, 83-122, 138-195 | Target estimate `id`, every `attachmentIds[]` entry in `files`, source document membership, effective source scope and existing non-widening rule. Preserve private flags and source-branch stamps. |
| `insurance-estimates/[id]/submit/route.ts` POST 18-83, 88-127 | Primary estimate `id`, stored warehouse, customer, vehicle, insurance company and copied line IDs, service types and inventory items used in the revision snapshot. |
| `insurance-estimates/[id]/review/route.ts` PUT 21-43, 69-99, 112-177 | Primary estimate `id`, every `items[].id` as an estimate-line ID belonging to the estimate, and inventory references used in aggregate recalculation. Preserve review-state and editable-line restrictions. |
| `insurance-estimates/[id]/revise/route.ts` POST 21-75, 85-149, 160-184 | Primary estimate `id`, stored warehouse, customer, vehicle, insurance company, snapshot line IDs, service types and inventory items. `changeReason` is text. |
| `insurance-estimates/[id]/convert/route.ts` POST 47-121, 147-248, 384-455, 471-520, 550-585, 635-652 | Primary estimate `id`, `itemAdjustments[].itemId` as an estimate-line ID, source customer, vehicle, warehouse, applicable insurance relationships, service types and inventory items consumed by conversion. Validate existing `workOrderId` and `workOrderIds[]` when carried forward, and line conversion links when used. Apply the same availability checks to `checkOnly` before returning stock information. |

`src/lib/validation/schemas/insurance.ts:73-119,150-187,190-246` confirms
the distinction between inventory item IDs and estimate-line IDs.

The estimate conversion must read the authoritative relationships under the
document lock. The existing early read at lines 89-99 and later status-only
lock at lines 385-390 cannot serve as separate sources of truth for the new
validation.

#### Appointments

| Route and verified lines | Reference obligations |
|---|---|
| `appointments/route.ts` POST 215-278, 287-350 | `customerId`, `vehicleId`, `serviceTypeId`. Validate the vehicle owner before using it in a mismatch response. Preserve default-branch authorization and recurrence. `parentAppointmentId` is generated from the inserted parent. |
| `appointments/[id]/route.ts` PUT 107-120, 300-403, 415-480, 535-544 | Primary `id`. Supplied `customerId`, `vehicleId`, `serviceTypeId`, `workOrderId` and applicable `warehouseId`. Validate current linked work order when its state is consulted. Preserve link/stamp agreement, scheduling rules and customer notification requirements. |
| `appointments/[id]/route.ts` PUT with `createWorkOrder` 123-195, 203-280 | Locked appointment `id`, stored `customerId`, `vehicleId`, `serviceTypeId`, supplied or resolved effective `warehouseId`, and existing relationship IDs consumed by conversion. Validate explicitly supplied references without changing which source fields are copied. Preserve appointment branch ownership and warehouse agreement. |
| `appointments/[id]/route.ts` DELETE 564-653 | Primary `id`, linked work orders and recurring children when their state determines deletion. Constrain children by tenant and `parentAppointmentId`. |

The accepted appointment fields are defined in
`src/lib/validation/schemas/work-orders.ts:127-163`.

#### Read-only dispositions

These files establish no write relationship and require no new write validator.

| Route | Reason |
|---|---|
| `work-orders/[id]/activity/route.ts:15` | GET activity history |
| `insurance-estimates/[id]/revisions/route.ts:14` | GET revision history |
| `insurance-estimates/attachments/browse/route.ts:24` | GET attachment selection |
| `appointments/check-conflicts/route.ts:12-50` | POST performs a scheduling lookup |
| `appointments/check-customer/route.ts:12-50` | POST performs an appointment lookup |

GET handlers alongside write handlers retain their existing read protections.

Template administration belongs to slice 2. Consuming a template belongs to
slice 1. The independent sale producer in `sales/route.ts:1933-1942,2985-2993`
belongs to slice 4, including its work-order relationship.

### Verification strategy

#### Shared validator

Use migrated PGlite to exercise:

- Tenant A and tenant B with independent users and business records.
- Company access, direct branch grants, activity grants and empty scope.
- Tenant-wide, directly stamped, warehouse-derived and parent-derived rows.
- Authorized system catalogues and tenant-owned custom catalogues.
- Missing IDs, foreign IDs, unavailable branch IDs and wrong-parent children.
- Repeated IDs, repeated IDs under different parents, empty collections and
  mixed-validity collections.
- Statement counts for one reference compared with many references of the
  same kind.
- Transaction rollback and reference stability through completion.

#### Route families

For every applicable family, exercise authorized create and update operations,
unavailable references, same-tenant out-of-scope references, omitted fields,
permitted clears, repeated IDs and mixed-validity submissions.

Record the WSR-012 regression failing against the original implementation
before applying the correction. Retain the same test afterward.

For conversions, assert that rejection leaves the source, counters, document
lines and conversion links unchanged. For financial and inventory operations,
also compare balances, movements, postings, payments and notification effects.

Exercise malformed input and unauthorized operations separately to preserve
their existing contracts.

#### Public response equivalence

For both legacy and version `1`, submit equivalent requests differing only
in the unavailable reference. Compare HTTP status, response bytes and
contract-relevant headers. Exclude only the generated request identifier
where present. Compare against the exact expected body as well.

Use a same-tenant warehouse outside the caller's branch scope as a third
equivalence case on an otherwise authorized operation.

#### Existing expectations requiring explicit reconciliation

- `src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts:442-471`
  currently expects a 403 for work-order creation using another branch's
  warehouse. Apply the clarified 400 contract to the supplied unavailable
  warehouse. Retain the assertions that no stock information, order or
  counter change results. Keep separate operation-level 403 coverage.
- `src/app/api/__tests__/branch-scope-review2-fixes.pglite.test.ts:816-827`
  and `attachment-storage-private.pglite.test.ts:520-536` currently expect
  404 for refused attachment links. Reconcile unavailable link references
  with the clarified generic contract while retaining all non-widening,
  privacy and no-copy assertions.
- Preserve primary-resource 404 cases in
  `branch-scope-strict-404.pglite.test.ts:303-306,358-360`.
- Preserve existing hierarchy conflicts and rollback coverage in
  `insurance-estimate-convert.pglite.test.ts:3-8`.
- Preserve renderer isolation tests in
  `src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts:222-286`.

Document intentional public-contract changes in the PR. Never relax an
assertion to accept multiple statuses merely to make a suite pass.

### Acceptance and closure

Slice 1 requires all applicable US1 scenarios and its US2/US3 cases, including
SC-002 through SC-009 and SC-011 for the covered operations.

Ticket A closes only after all five slices satisfy SC-001 through SC-011,
every applicable operation has recorded acceptance evidence, and every
excluded entry has a documented reason.

No historical row repair or production cleanup is included.

## Complexity Tracking

No Constitution deviations are proposed. No exception is required.

## Storage side effects (analyze round 3, U01)

Uploads of inspection photos and estimate attachments validate every reference before any object is written. When the database transaction fails after a new object was stored, a compensating step deletes that new object. A pre-existing deduplicated object that another row still references is never deleted. T049 and T054 carry the forced-failure tests.
