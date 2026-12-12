# Phase 0 Research: Tenant-Scoped References on Writes

**Date**: 2026-12-12
**Branch**: `claude/ticket-a-tenant-refs`
**Spec**: [spec.md](./spec.md)

All product decisions are settled by `spec.md:15-19`. This document records
the technical decisions needed to implement them.

## R1. Shared validator shape

**Decision**

Create one module at `src/lib/validation/tenant-references.ts` exposing
`assertReferencesAvailable(tx, session, refs)` and a dedicated refusal mapper.

Represent references as a closed TypeScript discriminated union. Include the
expected parent on child references. Add new kinds only when a delivery slice
introduces an actual caller.

**Rationale**

The API already uses several transaction wrappers and route-specific
validation schemas. A shared validator can work with all of them while
keeping their input parsing and domain behavior intact.

The same UUID field name can identify different kinds of rows.
`insurance-estimates/[id]/items/route.ts:237,444,701` uses `itemId` for an
inventory item on POST and an estimate line on PUT and DELETE.

**Alternatives considered**

- Independent route helpers duplicate the policy and its error behavior.
- A generic table-and-column API lets callers accidentally omit required
  ownership, parent or scope predicates.
- A schema-only solution cannot establish database ownership or transaction
  stability.
- A new repository layer introduces abstraction beyond the immediate need.

## R2. Authenticated scope source

**Decision**

Read the tenant from `session.user.tenantId` and effective scope from
`scopeOf(session)` using the same session instance inside the tenant callback.

**Rationale**

`src/lib/branches/scope.ts:48-90` loads active users, company access, direct
branch grants and activity grants. Activity grants expand over the branches
of the activity. The effective result is a `BranchScope`, not a separate
client-provided business identifier.

`src/lib/db/tenant-context.ts:144-155,176-220` resolves and remembers the
effective scope. `scopeOf` at `src/lib/branches/scope.ts:261-275` throws
when no request scope has been loaded.

`COMPANY_SCOPE` at line 21 represents all branches of the authenticated
company. Explicit tenant predicates remain mandatory.

**Alternatives considered**

- Reconstructing scope from session roles loses the database-backed grant
  semantics.
- Loading scope independently for every reference duplicates queries and can
  produce inconsistent authorization decisions.
- Falling back to `COMPANY_SCOPE` when the loader has not run defeats the
  existing fail-closed behavior.
- `withScopeElevated` is reserved for existing bounded cross-branch workflows.

## R3. Ownership and scope classification

**Decision**

Use explicit tenant equality for every tenant-owned row and join. Apply the
existing direct-branch, warehouse-derived, parent-derived and document rules
according to the reference kind.

**Rationale**

The established classification is documented in
`docs/pospay/specs/station-1.9b-scoped-reads.md:133-152`.

The relevant helpers are:

| Helper | Location | Use |
|---|---|---|
| `branchFilter` | `src/lib/branches/scope.ts:176-183` | Direct branch predicates |
| `warehouseBranchFilter` | `src/lib/branches/scope.ts:222-229` | Warehouse-derived branch predicates |
| `branchFilterAny` | `src/lib/branches/scope.ts:196-207` | Existing either-end visibility |
| `requireBranchAccess` | `src/lib/branches/scope.ts:117-128` | Operation authorization |
| `requireCompanyScope` | `src/lib/branches/scope.ts:140-147` | Company-only operations |
| `requireAnyBranchAccess` | `src/lib/branches/scope.ts:312-326` | Permitted either-end operations |
| `assertRowFoundInScope` | `src/lib/branches/scope.ts:382-393` | Existing primary-resource authorization |
| `documentBranches` | `src/lib/branches/document-scope.ts:74-154` | Document branch derivation |
| `documentInScope` | `src/lib/branches/document-scope.ts:240-248` | Document visibility after existence is established |
| `resolveAttachmentBranch` | `src/lib/files/attachment-access.ts:200-249` | Source attachment scope and historical stamps |

Company scope removes a branch restriction only. The validator must
independently prove existence and ownership. In particular,
`documentInScope` returns true for company scope before checking document
existence, so it cannot establish availability by itself.

A tenant-wide customer, supplier, vehicle, item, user or cost center must
remain usable through an authorized workflow without inventing a branch
assignment requirement.

**Alternatives considered**

- Branch-filtering every table would incorrectly restrict shared master data.
- Tenant filtering alone would omit the established branch rules.
- Mapping every `BranchScopeError` to validation failure would change
  operation-level authorization.

## R4. Query batching

**Decision**

Collect all known references before querying. Deduplicate UUIDs for physical
lookups, group by table, select the minimum required columns and compare the
results against every required relationship.

Use one set-based availability query per participating table per independent
validation set. Include parent and warehouse predicates through joins or
batched parent maps.

**Rationale**

Estimate creation accepts up to 500 lines, conversion accepts up to 500
adjustments and attachment linking accepts up to 200 IDs.

See `src/lib/validation/schemas/insurance.ts:110,187,197-200,211-215`.

A returned ID set alone is insufficient for child validation. If one child
is requested against two different parents, each relationship must be
independently satisfied.

Some relationships are discovered only after loading a locked source
document or template. Resolve those dependency stages in batches. Reuse
previously validated rows within the same transaction where their scope and
lock requirements match.

Attachment linking must batch source parent resolution by recognized document
type. Preserve the semantics of `resolveAttachmentBranch` without introducing
a database read per source file.

**Alternatives considered**

- One query per UUID creates line-count-dependent database traffic.
- `Promise.all` over individual lookups keeps the same query-count problem.
- Counting returned rows without preserving parent keys can accept an
  incorrect relationship.
- A broad cross-request cache would outlive the authenticated transaction.

## R5. Integration with existing vehicle-import validation

**Decision**

In slice 5, fold the lookup policy of `verifyVehicleImportReferences` into
the shared module. Keep the existing helper as a thin adapter only while its
call sites need compatibility. Remove duplicated lookup logic once both
routes call the shared validator.

**Rationale**

`src/lib/dealership/vehicle-imports-server.ts:33-87` already distinguishes:

- `vehicleInventoryId`, scoped through the vehicle's warehouse.
- `supplierId`, shared inside the tenant.
- `purchaseOrderId`, scoped through the purchase-order branch stamp.

The existing calls are in `src/app/api/vehicle-imports/route.ts:127` and
`src/app/api/vehicle-imports/[id]/route.ts:94`.

Preserve these classifications. Replace reference-specific
`ImportTaxValidationError` wording with the common reference refusal.
Keep genuine import-tax errors, amount derivation and currency rules intact.

Retain and extend:

- `src/app/api/__tests__/vehicle-imports-put-nulls.pglite.test.ts`
- `src/app/api/__tests__/vehicle-imports-gcc-customs.pglite.test.ts`

**Alternatives considered**

- Leaving two independent validators would let their public contracts and
  ownership rules diverge.
- Replacing the entire dealership helper would unnecessarily disturb
  unrelated import calculations.

## R6. Error mapping

**Decision**

Throw `ReferenceUnavailableError` without public parameters or row details.
Translate it through `errorResponse` using the existing legacy message
`Validation failed` and catalogue code `VALIDATION_FAILED`.

**Rationale**

The existing contract already supplies everything required:

- `src/lib/errors/catalogue.ts:54` declares an empty parameter set.
- `src/lib/errors/contract.ts:9-31,88-112` negotiates representations.
- `src/lib/errors/response.ts:46-61` builds the response and preserves `Vary`.
- `src/lib/errors/resolve.ts:27` maps the legacy message.
- `src/lib/errors/message-keys.ts:10` maps the localized code.
- `messages/ar/errors.json:3` and `messages/en/errors.json:3` contain the
  existing translations.

The parser in `src/lib/validation/helpers.ts:76-90` may include field issues
for malformed input. Unavailable references must omit those details.

Map the error after rollback and before generic handling. Existing handlers
use both outer catches and promise rejection handlers, for example
`src/app/api/work-orders/[id]/services/route.ts:232-250`.

**Alternatives considered**

- 404 remains appropriate for missing primary resources.
- 403 remains appropriate for denied operations.
- Per-reference messages or field descriptors would create unnecessary
  differences between otherwise equivalent refusals.
- A new catalogue code would contradict the settled PM decision.

## R7. Historical relationships and nullable inputs

**Decision**

Validate supplied non-null IDs and the existing relationships actually
consumed by the requested operation. Preserve permitted clears and unrelated
historical values.

**Rationale**

`spec.md:17,118-120,136` separates operational validation from historical
remediation.

`src/lib/validation/helpers.ts:18-27,73-75` preprocesses null values.
`src/lib/validation/schemas/common.ts:19-22` permits nullish optional UUIDs.
An update handler that distinguishes omitted values from clears must retain
that distinction through parsing.

For example, `work-orders/[id]/services/route.ts:334-335` expressly supports
unassigning a technician.

**Alternatives considered**

- Revalidating the entire stored document would block unrelated edits.
- Validating changed values only would ignore explicitly resubmitted IDs.
- Clearing invalid historical relationships automatically would constitute
  an unauthorized data correction.

## R8. Transaction lifetime and concurrency

**Decision**

Perform validation on the same transaction handle used for the business
write. Use batched `FOR SHARE` locks where a referenced row's ownership,
branch or parent can change before completion. Preserve `FOR UPDATE` for
source documents and rows the operation already modifies.

Acquire locks in a deterministic table and ID order consistent with the
existing workflow. Lock the underlying parent or warehouse rows used to
derive mutable scope. Use separate batched lookups where an outer join
cannot safely lock the required row.

**Rationale**

`src/lib/db/tenant-context.ts:109-129` establishes the outer transaction and
nested savepoint behavior.

Existing precedents include:

- `src/lib/branches/writers.ts:57-75` locks a warehouse with `FOR SHARE`.
- `src/app/api/work-orders/[id]/route.ts:301-311` locks the work order.
- `src/app/api/appointments/[id]/route.ts:130-141` locks the appointment.
- `src/app/api/insurance-estimates/[id]/convert/route.ts:384-390` locks the
  estimate but currently selects only its status.

For conversion, obtain the effective source relationships from the locked
document and its authoritative line set. Validate them before calculating or
copying dependent data. Prevent concurrent line edits from invalidating the
validated set through compatible parent and child locking.

**FR-017 acceptance (Constitution III)**

Start with two-tenant PGlite tests. Record the transaction, locked tables,
keys, lock modes and acquisition order for each mutable ownership, branch
and parent dependency. Cover the authoritative conversion source and lines,
including how line writers serialize membership changes with conversion.

1. Commit an invalidating change before the authoritative read. The operation
   must see the change, refuse the unavailable relationship with the generic
   400 and leave no business changes or external effects.
2. Pause after validation, before completion. From an independent transaction
   attempt a conflicting reassignment or deletion. Show that it cannot commit
   until the outer transaction commits or rolls back. Verify valid state at
   successful commit and zero partial effects on rollback. Use synchronization
   and observed lock outcomes, never elapsed time alone.

Record test names, interleavings and final state in the acceptance inventory.
PGlite suffices when it demonstrates the required outcomes. A single queued
connection cannot prove blocking. Only for a real race PGlite cannot reproduce,
document the limitation and require a passing two-session `*.pg.test.ts` on
local throwaway Postgres for that race. Keep the PGlite coverage.

**Alternatives considered**

- Pre-transaction validation leaves a gap before the write.
- An unlocked existence query cannot guarantee mutable branch membership
  through completion.
- Converting every database exception into `VALIDATION_FAILED` would conceal
  unrelated failures.
- Blanket serializable isolation would change unrelated workloads and
  introduce unnecessary retry requirements.

## R9. Public contract versus existing operation checks

**Decision**

Classify the purpose of the checked identifier before choosing the response.

An otherwise authorized operation with an unavailable supplied relationship
returns the common 400. An operation denied because of its existing target,
permission or established operation branch retains its existing 403 or
RLS-hidden 404.

A permitted reference that conflicts with another independently authorized
branch stamp retains the existing hierarchy conflict.

**Rationale**

`spec.md:15-16` resolves the distinction. Station 1.8 hierarchy helpers remain
authoritative for branch agreement.

For direct work-order creation, a submitted inaccessible `warehouseId` is
an unavailable reference. The subsequent operation branch check still
protects the resolved destination. For conversion, an inaccessible source
estimate remains subject to the existing operation authorization.

Stock transfer creation and shipment require the source branch, receipt
requires the destination branch, and cancellation allows either end.
See `docs/pospay/specs/station-1.9-scoped-permissions.md:98-109` and
`src/app/api/stock-transfers/route.ts:144-158,253`.

Retain permitted counterpart branches and returns. Only explicitly supported
workflow rules may relax ordinary branch membership for a counterpart.
Tenant ownership always remains mandatory.

**Alternatives considered**

- Changing every existing branch refusal would break operation semantics.
- Requiring both transfer endpoints to be within the actor's ordinary scope
  would restrict an existing authorized workflow.

## R10. Migration and deployment

**Decision**

No migration, backfill, new table, feature flag or production cleanup.

**Rationale**

The existing schema already identifies the tenant, branch, warehouse and
parent relationships needed by the validator. The feature changes request
handling and transaction behavior.

**Alternatives considered**

Composite foreign keys or new database policies could provide additional
database-level guarantees, but would introduce independently governed schema
and historical-data work. They are outside the present implementation.

## R11. Row locks on shared catalogue rows

**Decision**

The shared catalogue tables `vehicle_types`, `inspection_templates`,
`inspection_categories`, `inspection_checklist_items` and
`vehicle_type_diagram_views` are read **without** a row lock. Every other
participating table is locked `FOR SHARE`, ordered by `id`, inside the caller's
transaction.

**Rationale**

`SELECT ... FOR SHARE` goes through the UPDATE path of the row, and the RLS
UPDATE policy of those tables hides the rows whose `tenant_id IS NULL` — the
system defaults every tenant is allowed to read. A locked read therefore returns
no row for an authorized system default and would refuse a reference that is
available to the request. Reading them without a lock keeps the ownership rule
(own tenant or eligible system default) and gives up only the lock on rows that
belong to no tenant and are changed by platform administration only.

**Alternatives considered**

- Locking the shared rows would refuse every authorized system default.
- A separate lock statement under a bypass role would move the check outside the
  tenant transaction and lose the transaction lifetime of R8.
- Changing the RLS policy is schema work outside this feature.

## Research conclusion

No product clarification remains open. The design can proceed to task
generation and consistency analysis. Test execution and acceptance evidence
remain implementation deliverables.
