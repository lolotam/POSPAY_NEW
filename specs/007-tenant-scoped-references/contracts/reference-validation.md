# Contract: Tenant Reference Validation

**Feature**: 007-tenant-scoped-references
**Status**: Proposed implementation contract

## 1. Internal API

**Module**: `src/lib/validation/tenant-references.ts`

```typescript
import type {
  TenantDb,
  TenantSessionContext,
} from '@/lib/db/tenant-context'

type ReferenceDb = Pick<TenantDb, 'select'>

type SimpleReferenceKind =
  | 'customer'
  | 'vehicle'
  | 'warehouse'
  | 'branch'
  | 'user'
  | 'costCenter'
  | 'serviceType'
  | 'item'
  | 'insuranceCompany'
  | 'insuranceAssessor'
  | 'estimateTemplate'
  | 'inspectionTemplate'
  | 'vehicleType'
  | 'workOrder'
  | 'appointment'
  | 'insuranceEstimate'
  | 'sale'

// The union is closed. Relationships outside it are validated by the named domain
// helpers only: verifyVehicleImportReferences (vehicle imports), the warehouse hierarchy
// agreement utility, and the document-scope utility (comments, files). Adding a kind
// requires updating this contract, data-model.md section 3 and task T015 together.
// The mode of the row lock a reference takes at its first read (review round
// 1, R1-06). 'share' is the default: the row cannot change owner, branch or
// parent while the operation runs. 'update' is requested by a caller that
// writes the row itself, so the final lock is taken at the first read and two
// concurrent operations never meet on a lock upgrade.
type ReferenceLockMode = 'share' | 'update'

type TenantReference =
  | { kind: SimpleReferenceKind; id: string; lock?: ReferenceLockMode }
  | {
      kind: 'workOrderPart' | 'workOrderService' | 'inspection'
      id: string
      workOrderId: string
      lock?: ReferenceLockMode
    }
  | {
      kind: 'inspectionResponse' | 'damageMark' | 'inspectionPhoto'
      id: string
      inspectionId: string
      lock?: ReferenceLockMode
    }
  | {
      kind: 'checklistItem'
      id: string
      templateId: string
      lock?: ReferenceLockMode
    }
  | {
      kind: 'diagramView'
      id: string
      vehicleTypeId: string
      lock?: ReferenceLockMode
    }
  | {
      kind: 'estimateLine'
      id: string
      estimateId: string
      lock?: ReferenceLockMode
    }
  | {
      kind: 'estimateAttachment'
      id: string
      estimateId: string
      lock?: ReferenceLockMode
    }
  | {
      kind: 'attachmentSource'
      id: string
      targetEstimateId: string
      lock?: ReferenceLockMode
    }
  | {
      kind: 'payment'
      id: string
      saleId: string
      lock?: ReferenceLockMode
    }
  // Added with the slice 1 callers of the estimate routes: an assessor may only
  // be stored next to the insurance company it belongs to, so the pair is one
  // relationship (data-model.md section 3, insurance_assessors.insurance_company_id).
  | {
      kind: 'insuranceAssessorOfCompany'
      id: string
      insuranceCompanyId: string
      lock?: ReferenceLockMode
    }
  // Review round 1, R1-08: an explicitly supplied inspection template has to
  // apply to the vehicle of the inspection. A template that names no vehicle
  // type applies to every vehicle; a template of another vehicle type does
  // not. 'vehicleTypeId' is the type of the vehicle, or null when the vehicle
  // carries none (data-model.md section 3, inspection_templates.vehicle_type_id).
  | {
      kind: 'inspectionTemplateForVehicle'
      id: string
      vehicleTypeId: string | null
      lock?: ReferenceLockMode
    }

// The canonical form of the id of a reference (lower case, trimmed), or null
// when the value is not a uuid. A caller that matches a supplied id against
// database rows uses this form for the match, in validation and in execution.
export declare function normalizeReferenceId(value: unknown): string | null

// The rows lockReferences read and locked, for the caller that reuses them.
// LockedReferenceRow maps every kind to the row type of its table.
export interface LockedReferences {
  row<K extends keyof LockedReferenceRow>(kind: K, id: string): LockedReferenceRow[K] | undefined
}

export declare function lockReferences(
  tx: ReferenceDb,
  session: TenantSessionContext,
  refs: readonly TenantReference[],
): Promise<LockedReferences>

// The void-returning form of lockReferences, for the callers that only need
// the refusal.
export declare function assertReferencesAvailable(
  tx: ReferenceDb,
  session: TenantSessionContext,
  refs: readonly TenantReference[],
): Promise<void>

export declare class ReferenceUnavailableError extends Error {}

export declare function referenceErrorResponse(
  request: Request,
  error: unknown,
): Response | null
```

This is the intended API shape. Every reference takes a row lock at its
first read: `share` by default and `update` when the caller writes the row
itself. `lockReferences` answers the rows it locked, so a caller reuses the
locked row instead of reading it again. The union is closed (see the rule above the type):
a new kind is added only together with `data-model.md` §3 and T015. For slice 1,
`file` and `inspectionCategory` are checked inside their parent relationships
(`inspectionPhoto`/`estimateAttachment` and `inspectionTemplate`), not as separate
kinds; `taxTemplate`, `activity`, `posOpeningEntry`, `warehouseStock`,
`serialNumber`, `estimateRevision` and `estimateLegacyAttachment` belong to later
slices and are added there with a present-day caller (constitution VII). If a domain helper requires an
additional transaction capability, widen `ReferenceDb` only to the required
Drizzle methods.

### Preconditions

1. The caller has established the authenticated tenant transaction.
2. `session` is the original object passed to the tenant wrapper.
3. The operation's permission and primary-resource checks remain in place.
4. Client identifiers have passed their existing syntactic validation.
5. The caller supplies every relationship being established or consumed by
   this operation.
6. Optional values are handled according to their schema before collection.
7. The route supplies typed relationship contexts, never raw table names,
   SQL expressions or a client-selected ownership policy.
8. The route requests `lock: 'update'` for every row the operation writes
   itself, in the first validation pass that references the row, so no later
   pass of the same transaction upgrades a lock it already holds.

### Success

Resolve when every supplied relationship is available: `lockReferences`
resolves with the locked rows and `assertReferencesAvailable` with `undefined`.

An empty reference set succeeds without an availability query. It does not
replace the caller's authentication or authorization requirements.

Successful validation authorizes no additional operation and changes no
database state.

### Refusal

Throw `ReferenceUnavailableError` if any required relationship:

- Does not exist.
- Belongs to another tenant.
- Falls outside the applicable effective scope.
- Has no determinable required branch for a scoped caller.
- Belongs to a different required parent.
- Has an unavailable required parent, warehouse or catalogue ancestor.
- Fails the existing attachment-source scope restrictions.
- Becomes unavailable before the operation can establish the relationship.
- Carries an identifier that is not a uuid.
- Is an explicit inspection template that does not apply to the vehicle of
  the inspection (`inspectionTemplateForVehicle`).

The exception carries no public submitted ID, owner, branch, table name,
database error, constraint name or field-level disclosure.

Do not convert an unrelated database failure, programming error or missing
request context into `ReferenceUnavailableError`.

### Mapper

`referenceErrorResponse(request, error)` returns the common HTTP response
only for `ReferenceUnavailableError`. It returns `null` for unrelated errors
so the existing handler can process them.

Invoke it after the transaction rejects. Do not catch the error inside the
transaction and return a success-shaped result that permits partial writes
to commit.

## 2. Scope and batching semantics

### Tenant ownership

For a regular tenant table, the availability query requires both the
authenticated `tenant_id` and the requested IDs.

Every joined tenant-owned table must satisfy the same ownership boundary.

Global catalogue and authorized system-default behavior is defined in
`../data-model.md`.

### Branch membership

Use `scopeOf(session)` from `src/lib/branches/scope.ts:261-275`.

- Direct stamp uses `branchFilter(scope, table.branchId)`.
- Branch identity uses `branchFilter(scope, branches.id)`.
- Warehouse-derived scope uses the tenant-owned warehouse and
  `warehouseBranchFilter(scope, warehouses.branchId)`.
- A child inherits its authorized parent and must satisfy the exact
  parent identifier.
- Company scope still requires tenant membership.
- Empty scope matches no branch-dependent record.
- A missing loaded scope fails closed through existing infrastructure.

Preserve the established transfer and return rules. A workflow-specific
counterpart is allowed only by the existing operation's explicit policy.
Ordinary references cannot request a scope exemption.

### Batching

For each independent validation set:

1. Group IDs by physical reference table.
2. Normalize and deduplicate UUID lookups with `normalizeReferenceId`, once,
   before any map, set or query is built, and use the normalized value in
   validation and in execution.
3. Execute one set-based availability query per participating table, locking
   its rows in ascending id order.
4. Include the required ownership, scope and relationship columns.
5. Match every requested relationship against the returned rows.
6. Reject the set when any required relationship is unavailable.

Where source records reveal additional IDs, validate their dependent sets
in batches within the same transaction.

A repeated child ID with different expected parents retains both
requirements.

### Transaction guarantees

Use the caller's transaction for validation and persistence.

Lock modes (review round 1, R1-06):

- Every reference takes its row lock at its first read. `share` is the
  default; a caller that writes the row requests `update`.
- One batch of one table carries the strongest mode requested for that table.
- Rows are locked in ascending id order.
- A caller requests `update` in the first validation pass that references a
  row it may write, so no later pass of the same transaction upgrades a lock
  it already holds.

Locked ancestry (review round 1, R1-07, R1-08):

- The parents of a child, and the stock location an estimate reaches its
  branch through, are locked with it in tenant-filtered batched queries, and
  the scope is computed from the locked rows.
- A parent lock is `share` unless the caller also references the parent with
  `lock: 'update'`. Simple kinds are read before child kinds, so a parent a
  caller locks for update is locked before its children.
- The rows of the current tenant in a catalogue with a nullable owner column
  are locked, with their ancestors (`checklist item → category → template →
  vehicle type`). A shared row (`tenant_id IS NULL`) is read without a lock:
  its policy is `SELECT`-only (migration 0123), so a locking read would hide
  every system default from the caller.

Preserve stronger existing document locks.

Use the authoritative locked source for conversions, including its line
membership and carried relationships. Do not treat an earlier unlocked
result as sufficient validation for a later write.

### Optional references

| Input | Required behavior |
|---|---|
| Omitted optional field | Preserve the stored relationship on update |
| Explicit permitted `null` | Clear the relationship |
| Empty string | Follow the existing schema preprocessing rule |
| Explicit non-null UUID | Validate even if unchanged |
| Missing required field | Existing malformed-input validation |
| Malformed UUID | Existing malformed-input validation |
| Historical ID unused by the operation | Preserve without historical remediation |
| Historical ID copied or consumed | Validate before use |

`confirmCustomerMismatch` can acknowledge only the existing authorized
customer/vehicle mismatch. It cannot waive tenant, scope or parent rules.

## 3. Public HTTP contract

### Common status and code

- HTTP status `400`.
- Catalogue code `VALIDATION_FAILED`.
- Legacy message `Validation failed`.
- No public parameters, field issues, details or reference-specific metadata.

Use the existing response primitive.

```typescript
errorResponse(
  request,
  { error: 'Validation failed' },
  {
    status: 400,
    issue: { code: 'VALIDATION_FAILED' },
  },
)
```

### Legacy representation

Selected when `X-PosPay-Error-Contract` is absent or unsupported.

```json
{"error":"Validation failed"}
```

### Version 1 representation

Selected when the request contains:

```http
X-PosPay-Error-Contract: 1
```

Response body:

```json
{"error":"Validation failed","issue":{"code":"VALIDATION_FAILED"}}
```

Both representations must include `X-PosPay-Error-Contract` in `Vary`.
Preserve any existing `Vary` values and applicable response headers.

The response uses `src/lib/errors/contract.ts:88-112` and
`src/lib/errors/response.ts:46-61`. No additional top-level `code`,
`reason`, `params`, `fieldIssues` or `details` is introduced.

### Localization

Retain the existing resolver and translations:

- `src/lib/errors/resolve.ts:27`
- `src/lib/errors/message-keys.ts:10`
- `messages/ar/errors.json:3`
- `messages/en/errors.json:3`

The legacy message remains stable. The client resolves the existing
catalogue code according to the current locale.

## 4. Response classification

| Situation | Public behavior |
|---|---|
| Missing or invalid authentication | Existing authentication response |
| Missing permission for the operation | Existing authorization response |
| Operation itself is outside the actor's permitted branch | Existing 403 or established RLS-hidden 404 |
| Missing primary document | Existing primary-resource 404 |
| Invalid JSON or malformed required input | Existing parser response |
| Supplied unavailable relationship | Generic 400 `VALIDATION_FAILED` |
| Supplied child relationship under the wrong required parent | Generic 400 `VALIDATION_FAILED` |
| Supplied branch-dependent relationship outside scope | Generic 400 `VALIDATION_FAILED` |
| Authorized references with incompatible branch stamps | Existing hierarchy conflict |
| Authorized customer/vehicle mismatch | Existing confirmation behavior |
| Stale optimistic-lock timestamp | Existing conflict response |
| Unrelated infrastructure failure | Existing internal-error handling |

### Identifier roles by method

For each method in the plan's Slice 1 inventory, apply these rules in order.

1. Preserve authentication, parsing and operation authorization. An operation
   denied by branch retains its established 403 or hidden 404.
2. A path `[id]` selects the primary work order, estimate or appointment on
   every method below its root, including actions and conversions. Missing
   or hidden targets retain 404. Collection creates have no primary ID.
3. Apply the table below to nested identifiers. For direct inspection PUT
   and DELETE, the scoped pair identifies one primary resource. Look it up
   as a pair without probing for the inspection under another order.
4. Other supplied or consumed relationship IDs listed for that method
   in the plan follow §3, including copied lines and stored links in use.
   Missing, foreign, wrong-parent and out-of-scope relationships all receive
   the same generic 400. Generated IDs, action flags and business text
   retain their domain handling.

| Operation | Identifier role | Expected response on unavailability |
|---|---|---|
| Inspection PUT, DELETE | Primary target `(id, inspectionId)` | Existing 404 for absent or hidden pair |
| Responses POST, damage marks POST/PUT/DELETE, photos POST/DELETE | Path `inspectionId` is a relationship under the primary order | Generic 400 |
| Parts PUT/DELETE, services PUT/DELETE | Body on PUT or query on DELETE selects related `partId` or `serviceId` under the order | Generic 400 |
| Inspections POST, responses POST | Related `templateId`, single or batched `checklistItemId` under the applicable template | Generic 400 |
| Damage marks POST/PUT/DELETE | Related `diagramViewId` on POST, body/query `markId` under the inspection on PUT/DELETE | Generic 400 |
| Photos POST/DELETE | Multipart `damageMarkId` and `responseId` on POST, query `photoId` on DELETE, all under the inspection | Generic 400 |
| Estimate items POST/PUT/DELETE | `itemId` references inventory on POST and an estimate line on PUT/DELETE | Generic 400 |
| Review PUT, convert POST including `checkOnly` | `items[].id` and `itemAdjustments[].itemId` respectively reference estimate lines | Generic 400 |
| Apply-template POST, attachments DELETE, attachments/link POST | Related `templateId`, estimate file `attachmentId`, source files `attachmentIds[]` respectively | Generic 400 |
| Appointment PUT including `createWorkOrder`, DELETE | Supplied or consumed work order, warehouse and recurring child relationships where applicable | Generic 400 |

Record each identifier role and expected response per method before integration.
Test primary lookup separately from relationship substitution on a valid target.

## 5. Acceptance contract

For each applicable relationship on an authorized target and each supported representation:

1. Start with an authorized operation and valid test data.
2. Substitute a well-formed missing identifier.
3. Substitute the corresponding identifier owned by the second tenant.
4. Where applicable, substitute a same-tenant identifier outside scope.
5. Verify the expected status and exact public response bytes.
6. Verify the contract header in `Vary`.
7. Verify the absence of business changes and external effects.

Compare raw response bytes. Do not parse and reserialize the JSON before
the equality assertion. Exclude only the generated request identifier if
the surrounding response infrastructure adds one. The contract bodies
defined here contain no request identifier.

The same checks apply to nested lines, attachment lists, document
conversions and wrong-parent relationships.

No unavailable-reference response may identify an existing record,
ownership boundary, warehouse, branch, customer, vehicle or database
constraint.
