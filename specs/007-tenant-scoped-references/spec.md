# Feature Specification: Tenant-Scoped References on Writes

**Feature Branch**: `claude/ticket-a-tenant-refs`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "Ticket A — WSR-012 class, heavy tier. Prevent work orders and other tenant-owned records from storing client-supplied references belonging to another tenant or outside the user's permitted scope. Preserve the notification renderer protections introduced in Station 2.6."

## Clarifications

### Session 2026-12-12

- Q: Which public error represents an unavailable supplied reference? → A: HTTP 400 `VALIDATION_FAILED` with a generic message, identical for a nonexistent id and a foreign-tenant id; a test asserts the two responses are byte-identical apart from the request id. (PM)
- Q: Does an out-of-scope branch reference get the same response as a nonexistent one? → A: Yes. A referenced branch (or branch-owned object) outside the user's scope is an unavailable reference. Existing operation-level 403s stay where the operation itself is branch-gated. Why this differs from 1.9a's explicit `BRANCH_OUT_OF_SCOPE`: those errors answer whether the user may perform the operation; this feature answers whether a referenced object may be used, and naming it would disclose that the object exists. (PM)
- Q: How do updates treat historical invalid relationships? → A: Validate newly supplied references and existing relationships the operation uses; unrelated edits proceed. Historical remediation is a separate data change needing the owner's yes and is out of scope for this spec. (PM)
- Q: Atomicity of bulk submissions? → A: Keep each workflow's existing transaction boundary: a document and its dependent records succeed or fail together; independent import rows keep per-row outcomes. (PM)
- Q: How is delivery divided? → A: One specification, five slices, each a heavy-tier PR: (1) work orders, insurance estimates and appointment conversions (the P1 leak, first; may proceed ahead once its own analyze is clean), (2) master data, (3) inventory and branches, (4) sales and purchasing, (5) remaining document producers. One shared reference validator, reused by every route; no per-route copies. Ticket A closes when every applicable family meets the success criteria. (PM)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Save work orders with authorized references only (Priority: P1)

A service advisor creates or edits a work order with authorized customers, vehicles, warehouses, staff, services and parts. Insurance associations enter through estimates and linked records.

When a supplied reference is unavailable to the advisor, the system refuses the operation without saving any part of the change or revealing information about the unavailable record.

**Why this priority**: The reported WSR-012 issue permits invalid relationships between companies. Work orders feed customer notifications, invoices, appointments and insurance workflows. Preventing invalid relationships at creation and update protects every subsequent use of those records.

**Independent Test**: Using two tenants and separate branch assignments, demonstrate that an advisor can create and update a work order with authorized references, that unavailable references are refused, and that rejected operations leave the original business data unchanged.

**Acceptance Scenarios**:

1. **Given** an advisor with permission to create work orders and authorized references for every supplied field, **When** the advisor creates a work order, **Then** the work order and its associated lines are saved successfully.
2. **Given** a work order creation request containing a reference belonging to another tenant, **When** the advisor submits it, **Then** the entire operation is refused with the standard unavailable-reference response.
3. **Given** an authorized work order, **When** an update supplies an unavailable customer, vehicle, warehouse, assignee or cost center, **Then** the update is refused and the order remains unchanged.
4. **Given** an advisor restricted to a branch, **When** a supplied reference requires access to a branch outside that scope, **Then** the operation is refused under the reference-disclosure rules.
5. **Given** an otherwise valid work order containing several service or part lines, **When** any supplied line references an unavailable record, **Then** no portion of the operation is saved.
6. **Given** a work order with valid existing relationships, **When** an advisor updates an unrelated field without resubmitting those relationships, **Then** the permitted update succeeds and the existing relationships are preserved.
7. **Given** an appointment or insurance estimate that can produce a work order, **When** the conversion would establish an unauthorized relationship, **Then** no work order is created and the source document remains unchanged.
8. **Given** an authorized estimate workflow, **When** create or update supplies an unavailable `insuranceCompanyId` or `assessorId`, or conversion consumes an unavailable insurance relationship, **Then** the standard refusal precedes any write or `checkOnly` stock disclosure.

---

### User Story 2 - Apply the same reference rules across business workflows (Priority: P1)

A user creates or changes business records across POSPAY_NEW. The same tenant and scope rules apply whether the user works with customers, vehicles, inventory, branches, insurance, appointments, sales, purchases or another workflow that establishes relationships between records.

**Why this priority**: Tenant isolation is a product-wide guarantee under Constitution Principle I. Users must receive the same protection across direct entry, document conversion, nested items and bulk operations.

**Independent Test**: For each applicable route family in the inventory, demonstrate successful authorized writes, consistent rejection of unavailable references and preservation of business data following rejection.

**Acceptance Scenarios**:

1. **Given** an authorized user creating a business record, **When** every supplied reference belongs to the current tenant and satisfies the applicable scope, **Then** the workflow continues under its existing business rules.
2. **Given** a user authorized to edit a record, **When** a replacement reference belongs to another tenant, **Then** the existing relationship is preserved and the operation is refused.
3. **Given** a document containing multiple referenced records, **When** one reference is unavailable, **Then** the document and its dependent business changes are refused together.
4. **Given** a tenant-wide record shared by all branches, **When** a branch-scoped user references it through a permitted workflow, **Then** the reference is accepted subject to the existing business rules.
5. **Given** a company-wide user, **When** the user supplies a reference belonging to a different tenant, **Then** the operation is refused regardless of the user's company-wide privileges.
6. **Given** a workflow with established cross-branch permissions, **When** all applicable permissions and relationship conditions are satisfied, **Then** the workflow retains its existing permitted behavior.

---

### User Story 3 - Receive consistent refusals without disclosing another company's records (Priority: P2)

A user submits a business record containing a reference that cannot be used. The user receives a consistent explanation that the reference is unavailable and can correct the submission without learning whether another company owns the record.

**Why this priority**: A refusal must protect the confidentiality of other tenants while remaining understandable to existing clients and users.

**Independent Test**: Compare the public responses for equivalent unsuccessful submissions under both supported error representations and verify that neither representation discloses ownership or record details.

**Acceptance Scenarios**:

1. **Given** otherwise equivalent submissions containing a nonexistent reference and a reference belonging to another tenant, **When** the operation is refused, **Then** both responses have the same status, public message, error code and public response structure.
2. **Given** a client using the legacy error representation, **When** a reference is refused, **Then** the client receives the agreed legacy error body.
3. **Given** a client requesting error contract version `1`, **When** the same reference is refused, **Then** the client receives the legacy body with the agreed structured error descriptor.
4. **Given** any refused reference, **When** the response is displayed in Arabic or English, **Then** it contains no information identifying another company, branch, customer, vehicle or other unavailable record.
5. **Given** a refused work-order operation, **When** the operation completes, **Then** no customer notification, invoice, stock movement or financial posting is generated from the rejected change.

---

### Edge Cases

- A submitted reference is syntactically valid but does not identify an available record.
- An optional reference is omitted, explicitly cleared or replaced.
- A required reference is missing or malformed.
- An update repeats an existing reference without changing its value.
- A valid parent document contains an unavailable reference in a nested line or attachment list.
- A child identifier belongs to the current tenant but belongs to a different parent document.
- A branch-scoped user references a resource whose branch is determined through its warehouse or parent document.
- A branch-dependent resource has no determinable branch.
- A company-wide user references a record from another tenant.
- A user has an empty branch scope or no established scope.
- A user supplies a valid tenant-wide customer, supplier or other shared master record while operating within a restricted branch.
- A permitted document conversion carries relationships from an existing source document.
- A referenced record becomes unavailable before the operation is completed.
- A request contains both valid and invalid references, including repeated identifiers.
- An existing record contains an invalid historical relationship established before this feature.
- A customer–vehicle mismatch is explicitly acknowledged through `confirmCustomerMismatch`. This acknowledgement must never override tenant or scope restrictions.
- A reference is an external business identifier, such as a tax identification number, rather than a relationship to a tenant-owned record.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST establish the current tenant and the user's effective company, business and branch scope from the authenticated request before accepting tenant-owned references.
- **FR-002**: Every client-supplied identifier that establishes a relationship to a tenant-owned record MUST identify an existing record belonging to the current tenant before it is stored or used.
- **FR-003**: Every branch-dependent reference MUST satisfy the user's effective scope and the existing permission rules for the operation.
- **FR-004**: Company-wide access MUST remain limited to the current tenant.
- **FR-005**: Tenant-wide master records MUST remain available to authorized users across branches according to their existing classification.
- **FR-006**: The system MUST refuse a branch-dependent reference when the required branch membership cannot be established for a scoped user.
- **FR-007**: The system MUST preserve existing business rules for operations involving multiple branches, including transfers, returns and other explicitly permitted cross-branch workflows.
- **FR-008**: The existing work-order schemas MUST remain unchanged. Direct writes MUST validate supplied `customerId`, `vehicleId`, `warehouseId`, `assignedTo` and `costCenterId` and service types, technicians and part items where accepted. Estimate creation and update MUST validate supplied `insuranceCompanyId` and `assessorId`. Conversion and work-order operations MUST validate insurance relationships they consume.
- **FR-009**: Work orders created indirectly through appointments, insurance estimates or other document conversions MUST satisfy the same reference requirements as directly created work orders.
- **FR-010**: The system MUST apply equivalent requirements to other API operations that store or use client-supplied tenant-owned references, including those listed in the route inventory.
- **FR-011**: Reference requirements MUST apply to individual fields, nested objects, arrays, document lines, attachment associations, bulk submissions and identifiers supplied through route parameters.
- **FR-012**: A referenced child record MUST belong to the parent document specified by the operation whenever that relationship is required.
- **FR-013**: The system MUST distinguish omitted optional references from explicit requests to clear them and preserve existing field-specific nullability rules.
- **FR-014**: An explicitly supplied reference MUST satisfy the applicable requirements even when its value matches the currently stored value.
- **FR-015**: A client confirmation, override or acknowledgement MUST NOT waive tenant ownership or scope requirements.
- **FR-016**: A refused operation MUST leave its business records, dependent records, stock balances, financial postings and notification state unchanged.
- **FR-017**: The system MUST maintain reference validity through completion of the operation. A reference that becomes unavailable before completion MUST prevent the affected operation from establishing the invalid relationship.
- **FR-018**: A nonexistent reference and a reference belonging to another tenant MUST produce indistinguishable public responses for equivalent requests.
- **FR-019**: A reference outside the permitted branch scope MUST be refused without disclosing the referenced record's identity, owner or branch details.
- **FR-020**: The common refusal for an unavailable supplied reference MUST use HTTP `400` and the existing `VALIDATION_FAILED` error code (Clarifications, 2026-12-12). The public message MUST be generic and consistent across route families.
- **FR-021**: The system MUST preserve the existing distinction between reference validation, authentication failures, operation-level authorization failures, malformed input and a missing primary resource.
- **FR-022**: Both legacy and version `1` error representations MUST follow the existing error contract. Structured errors MUST contain only approved catalogue codes and permitted parameters.
- **FR-023**: Reference refusals MUST NOT expose submitted identifiers, tenant identifiers, other tenants' business data, database errors, constraint names or internal exception details.
- **FR-024**: Existing Arabic and English error presentation conventions MUST be preserved.
- **FR-025**: Privileged access MUST never resolve a tenant-owned record by identifier alone. The tenant ownership requirement applies to every use of a supplied reference.
- **FR-026**: The notification renderer protections introduced in Station 2.6 MUST remain effective. Rejected writes MUST NOT create notification content or events derived from unauthorized relationships.
- **FR-027**: The route inventory MUST account for every API operation that establishes a client-supplied relationship to a tenant-owned record. Each applicable operation MUST have a recorded reference set, scope classification and acceptance-test result.
- **FR-028**: Existing compliant behavior MUST be preserved and covered by regression evidence. Existing authentication, branch and business-rule checks MUST remain effective.
- **FR-029**: Every affected route family MUST have two-tenant PGlite coverage demonstrating the required behavior under Constitution Principles I and III.
- **FR-030**: The reported work-order defect MUST have regression coverage that demonstrates the incorrect behavior before the correction and the required behavior afterward.
- **FR-031**: Historical data correction, deletion and production cleanup MUST remain outside this feature unless separately authorized by the owner.

### Key Entities *(include if feature involves data)*

- **Tenant**: The company that owns a business record and defines its isolation boundary.
- **User Scope**: The authenticated user's effective company, business and branch permissions for the requested operation.
- **Tenant-Owned Reference**: A relationship to a record belonging to a particular tenant, whether submitted directly or through a nested or associated document.
- **Tenant-Wide Master Record**: A record shared across the branches of one tenant under the existing access rules.
- **Branch-Dependent Record**: A record whose permitted use depends on a direct branch assignment or a branch established through a related record.
- **Work Order**: A service document associated with a customer, vehicle, warehouse, responsible staff, services, parts and applicable insurance records.
- **Source Document**: An appointment, insurance estimate or other record from which a new document or relationship is created.
- **Document Line**: A dependent business record that belongs to a specific parent document and may reference other tenant-owned records.
- **Unavailable Reference**: A supplied relationship that cannot be accepted because the referenced record does not exist, belongs to another tenant or falls outside the applicable scope.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of applicable operations in the completed inventory refuse references belonging to another tenant.
- **SC-002**: 100% of equivalent nonexistent-reference and foreign-tenant-reference cases produce identical public status codes, messages, error descriptors and response structures within each supported error representation.
- **SC-003**: Zero new cross-tenant relationships are stored across all covered creation, update, conversion and bulk-operation scenarios.
- **SC-004**: 100% of branch-dependent reference scenarios outside the user's permitted scope are refused according to the agreed disclosure rules.
- **SC-005**: 100% of authorized same-tenant reference scenarios continue to succeed when all pre-existing business requirements are satisfied.
- **SC-006**: Zero rejected operations leave partial business records, changed document relationships, stock movements, financial postings or notification events.
- **SC-007**: Every applicable route family has passing two-tenant persistence tests, including creation and update wherever supported, with positive and negative cases for each applicable scope classification.
- **SC-008**: Every applicable work-order reference category is covered by regression evidence, including direct writes, nested lines and indirect creation through appointments and insurance estimates.
- **SC-009**: Zero notification messages produced by the covered scenarios contain another tenant's plate number, vehicle model, VIN, customer details or insurance information.
- **SC-010**: The final inventory contains zero unclassified applicable operations. Every excluded operation has a documented reason.
- **SC-011**: Both supported error representations pass the agreed response-equivalence checks for every covered route family.

## Assumptions

- This feature belongs to `specs/007-tenant-scoped-references` and is based on `0f5e9aad`.
- Ticket A is a heavy-tier tenancy change governed by Constitution version `1.1.0`, particularly Principles I, III and VII.
- Existing tenant isolation, authenticated request handling, business permissions and branch classifications remain authoritative.
- The scope includes API operations that establish relationships through direct submissions, nested records and document conversions.
- Existing tenant-wide master data remains shared within the tenant.
- Existing company-only operations and explicitly permitted cross-branch workflows retain their established access requirements.
- General changes to customer–vehicle ownership policy, insurance eligibility, employee assignment rules and financial calculations are outside this feature.
- Identifiers belonging to genuinely global catalogues and external business identifiers are excluded from tenant ownership checks where their classification is documented.
- Station 2.6 already introduced tenant filtering in `src/lib/notifications/templates/renderer.ts`. This feature preserves that behavior and addresses the write-side requirement.
- No historical data migration, production cleanup, deployment or new user interface is assumed.
- The error status and the treatment of historical relationships are decided in Clarifications (2026-12-12).

### Appendix A — Route inventory and acceptance coverage

The following inventory identifies relevant repository surfaces at `0f5e9aad`. Paths are relative to `src/app/api/` unless stated otherwise. Each path ending in `route.ts` denotes the corresponding API route file.

The work-order write defect and Station 2.6 renderer protection are taken from the ticket. Existing reference utilities and documented branch behavior are identified separately. A route-by-route vulnerability assessment was not performed, so the remaining entries describe required acceptance coverage without asserting that their current implementations are compliant or defective.

| Route family | File paths | References and relationships in scope | Baseline or coverage disposition |
|---|---|---|---|
| Work-order creation | `work-orders/route.ts` | Customer, vehicle, warehouse, assignee, cost center, service types and part items | Reported write-side defect. P1 regression required |
| Work-order update | `work-orders/[id]/route.ts` | Replacement relationships and stored estimate links used by transitions. No direct insurance ID inputs | Reported write-side defect. P1 regression required |
| Work-order parts | `work-orders/[id]/parts/route.ts` | Parent work order, part and inventory item | Acceptance coverage required |
| Work-order services | `work-orders/[id]/services/route.ts` | Parent work order, service, service type and technician | Acceptance coverage required |
| Work-order inspections | `work-orders/[id]/inspections/route.ts`, `work-orders/[id]/inspections/[inspectionId]/route.ts` | Work order, inspection and inspection template | Acceptance coverage required |
| Inspection details | `work-orders/[id]/inspections/[inspectionId]/responses/route.ts`, `work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts`, `work-orders/[id]/inspections/[inspectionId]/photos/route.ts` | Inspection, checklist items, diagram views, damage marks and associated files | Acceptance coverage required |
| Work-order invoicing | `work-orders/[id]/invoice/route.ts` | Work order, related sale, warehouse and payment references | Existing branch derivation documented in Station 1.8. Reference acceptance coverage required |
| Customers | `customers/route.ts`, `customers/[id]/route.ts`, `customers/[id]/credit/route.ts` | Payment terms and applicable related business records | Acceptance coverage required |
| Vehicles | `vehicles/route.ts`, `vehicles/[id]/route.ts` | Customer, vehicle type, make and model according to ownership classification | Acceptance coverage required |
| Items | `items/route.ts`, `items/[id]/route.ts` | Category, supplier, tax template and warehouse | Acceptance coverage required |
| Item associations | `items/[id]/supplier-costs/route.ts`, `items/[id]/warehouse-stock/route.ts`, `items/[id]/modifier-groups/route.ts`, `items/[id]/compatibility/route.ts` | Parent item, suppliers, warehouses, modifier groups and compatibility records | Acceptance coverage required |
| Inventory identifiers | `items/[id]/batches/route.ts`, `items/[id]/serial-numbers/route.ts`, `item-batches/route.ts`, `serial-numbers/route.ts` | Items, batches, serial numbers and stock locations | Acceptance coverage required |
| Warehouses | `warehouses/route.ts`, `warehouses/[id]/route.ts`, `warehouses/[id]/stock/route.ts` | Branch, warehouse and inventory relationships | Existing hierarchy agreement utility identified. Reference acceptance coverage required |
| Branches and activities | `branches/route.ts`, `branches/[id]/route.ts`, `branches/[id]/assignments/route.ts`, `activities/route.ts`, `activities/[id]/route.ts` | Activity, branch, user, warehouse and POS profile assignments | Existing company-scope and hierarchy rules apply |
| Suppliers | `suppliers/route.ts`, `suppliers/[id]/route.ts` | Payment terms and applicable supplier relationships | Acceptance coverage required |
| Insurance companies and assessors | `insurance-companies/route.ts`, `insurance-companies/[id]/route.ts`, `insurance-assessors/route.ts`, `insurance-assessors/[id]/route.ts` | Insurance company and assessor relationships where accepted | Acceptance coverage required |
| Insurance estimates | `insurance-estimates/route.ts`, `insurance-estimates/[id]/route.ts` | Customer, vehicle, warehouse scope and applicable lines. Test `insuranceCompanyId` and `assessorId` on POST and PUT and consumed insurance links on conversion | P1 regression required |
| Estimate associations | `insurance-estimates/[id]/items/route.ts`, `insurance-estimates/[id]/apply-template/route.ts`, `insurance-estimates/[id]/attachments/link/route.ts` | Estimate, item, service type, template and attachments | Acceptance coverage required |
| Estimate conversion and revision | `insurance-estimates/[id]/convert/route.ts`, `insurance-estimates/[id]/review/route.ts`, `insurance-estimates/[id]/revise/route.ts` | Source estimate, related lines and resulting work order | Existing conversion documented in Station 1.8. P1 regression required |
| Appointments | `appointments/route.ts`, `appointments/[id]/route.ts` | Customer, vehicle, service type, warehouse and work order | Existing indirect work-order creation documented in Station 1.8. P1 regression required |
| Sales | `sales/route.ts`, `sales/[id]/route.ts`, `sales/[id]/payments/route.ts` | Customer, vehicle, warehouse, shift, source documents, items, batches, serial numbers and payment relationships | Existing branch and shift rules apply. Reference acceptance coverage required |
| Held sales and sales orders | `held-sales/route.ts`, `held-sales/[id]/route.ts`, `sales-orders/route.ts`, `sales-orders/[id]/route.ts`, `sales-orders/[id]/create-invoice/route.ts` | Customer, vehicle, warehouse, shift, items and source order | Acceptance coverage required |
| Purchases | `purchases/route.ts`, `purchases/[id]/route.ts`, `purchases/[id]/items/route.ts`, `purchases/[id]/items/[itemId]/route.ts`, `purchases/[id]/payments/route.ts`, `purchases/[id]/return/route.ts` | Supplier, warehouse, purchase order, cost center, purchase lines and payment relationships | Existing branch derivation documented in Station 1.8. Reference acceptance coverage required |
| Purchase orders | `purchase-orders/route.ts`, `purchase-orders/[id]/route.ts`, `purchase-orders/[id]/items/route.ts`, `purchase-orders/[id]/items/[itemId]/route.ts`, `purchase-orders/[id]/receive/route.ts`, `purchase-orders/[id]/create-invoice/route.ts` | Supplier, warehouse, requisition, items, receipts and source documents | Acceptance coverage required |
| Procurement conversions | `purchase-requisitions/route.ts`, `purchase-requisitions/[id]/convert-to-po/route.ts`, `supplier-quotations/route.ts`, `supplier-quotations/[id]/convert-to-po/route.ts`, `purchase-receipts/route.ts` | Supplier, warehouse, items and source procurement documents | Acceptance coverage required |
| Inventory operations | `stock-movements/route.ts`, `stock-transfers/route.ts`, `stock-transfers/[id]/route.ts`, `stock-takes/route.ts`, `stock-takes/[id]/items/route.ts`, `stock-adjustments/bulk/route.ts` | Source and destination warehouses, items, stock records and document relationships | Existing transfer scope rules apply |
| POS profiles and shifts | `pos-profiles/route.ts`, `pos-profiles/[id]/route.ts`, `pos-profiles/[id]/users/route.ts`, `pos-opening-entries/route.ts`, `pos-opening-entries/[id]/close/route.ts` | Branch, warehouse, profile, user and opening entry | Existing shift and hierarchy checks documented in Station 1.8 |
| Vehicle imports | `vehicle-imports/route.ts`, `vehicle-imports/[id]/route.ts` | Vehicle inventory, supplier and purchase order | Existing `verifyVehicleImportReferences` utility used by both routes. Preserve and include in regression coverage |
| Dealership operations | `vehicle-inventory/route.ts`, `vehicle-inventory/[id]/route.ts`, `vehicle-sales/route.ts`, `test-drives/route.ts`, `trade-ins/route.ts` | Customer, inventory vehicle, warehouse, salesperson, dealer and sale relationships where accepted | Acceptance coverage required |
| Document associations | `comments/route.ts`, `comments/[id]/route.ts`, `document-activity/route.ts`, `files/route.ts` | Document type, document identifier, attachments and parent relationships | Existing document-scope utility identified |
| Other document producers | `layaways/[id]/complete/route.ts`, `restaurant-orders/route.ts`, `restaurant-orders/[id]/route.ts`, `import/execute/route.ts` | Client-supplied relationships carried into newly created or updated business records | Acceptance coverage required |
| Notification rendering | `src/lib/notifications/templates/renderer.ts` | Customer, vehicle and other notification-related tenant records | Read-side tenant filtering reported complete in Station 2.6. Regression protection only |

An inventory entry may cover multiple operations with different reference sets. Completion requires the applicable operations to be recorded individually. Read-only operations, operations accepting no tenant-owned relationships and genuinely global catalogue references must be classified accordingly.

### Appendix B — Existing project conventions

| Existing surface | Relevant established behavior |
|---|---|
| `.specify/memory/constitution.md` | Principle I requires tenant ownership, explicit tenant filtering, applicable user scope, privileged-read restrictions and two-tenant persistence evidence. |
| `src/lib/db/with-auth-tenant.ts` | `withAuthTenant` and `withAuthTenantTransaction` establish authenticated tenant context for route operations. |
| `src/lib/db/tenant-context.ts` | `withTenant` and `withTenantTransaction` establish the tenant database context. |
| `src/lib/branches/scope.ts` | `loadBranchScope`, `scopeOf`, `requireBranchAccess`, `requireCompanyScope`, `requireAnyBranchAccess`, `assertRowInScope`, `assertRowFoundInScope`, `branchFilter` and `warehouseBranchFilter` express existing scope rules. |
| `src/lib/branches/document-scope.ts` | `documentBranches`, `documentInScope` and `assertDocumentInScope` express scope rules for related documents and their associations. |
| `src/lib/branches/service.ts` | `assertShiftBranchReady`, `assertBranchActive` and `assertWarehouseBranchAgreement` express existing hierarchy and branch-consistency requirements. |
| `src/lib/dealership/vehicle-imports-server.ts` | `verifyVehicleImportReferences` provides an existing domain-specific precedent for verifying tenant-owned and branch-dependent relationships. |
| `src/lib/validation/schemas/work-orders.ts` | Defines accepted work-order, appointment, inspection, service and part fields, including required and optional identifiers. |
| `src/lib/validation/schemas/insurance.ts` | Defines insurance company, assessor, estimate, template, attachment and conversion inputs. |
| `src/lib/errors/contract.ts` | `X-PosPay-Error-Contract: 1` selects the structured representation. An absent or unsupported version selects the legacy representation. |
| `src/lib/errors/response.ts` | `errorResponse` preserves the legacy response and adds structured descriptors when requested. Both representations declare the contract header in `Vary`. |
| `src/lib/errors/catalogue.ts` | Existing generic outcomes include `VALIDATION_FAILED`, `NOT_FOUND`, `ROW_NOT_FOUND` and `FORBIDDEN`. These codes accept no parameters. |
| `src/lib/errors/message-keys.ts`, `src/lib/errors/resolve.ts` | Existing localized error-message resolution conventions. |
| `docs/pospay/specs/branch-writer-map.md` | Existing inventory of document writers and the source of branch ownership under Station 1.8. |
| `docs/pospay/specs/station-1.9-scoped-permissions.md` | Existing write permissions, company-only operations and cross-branch rules. |
| `docs/pospay/specs/station-1.9b-scoped-reads.md` | Existing classifications for branch-dependent and tenant-wide records. |

