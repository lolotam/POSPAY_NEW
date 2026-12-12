# Data Model: Tenant-Scoped References on Writes

**Feature**: 007-tenant-scoped-references
**Source of truth**: `src/lib/db/schema.ts`

## 1. Model changes

No persistent entity, column, index, migration or historical rewrite is
proposed.

The new model is an in-memory description of the relationships required by
one authenticated operation.

`TenantReference` is the closed discriminated union in `contracts/reference-validation.md` §1.
Every variant requires a server-defined `TenantReference.kind` and a validated UUID `TenantReference.id`.
Simple kinds carry only those fields. Each other variant requires its own context UUID.

| Kind | Required context |
|---|---|
| `workOrderPart`, `workOrderService`, `inspection` | `TenantReference.workOrderId` |
| `inspectionResponse`, `damageMark`, `inspectionPhoto` | `TenantReference.inspectionId` |
| `checklistItem` | `TenantReference.templateId` |
| `diagramView` | `TenantReference.vehicleTypeId` |
| `estimateLine`, `estimateAttachment` | `TenantReference.estimateId` |
| `attachmentSource` | `TenantReference.targetEstimateId` |
| `payment` | `TenantReference.saleId` |

Tenant identity and user scope come from the authenticated request context.
They are never accepted as reference payload fields.

## 2. Scope classifications

| Classification | Availability rule |
|---|---|
| Tenant-wide | Match the current tenant and requested ID. No branch predicate. |
| Direct branch | Match the current tenant and ID, then apply `branchFilter` to the row's branch stamp. |
| Branch identity | Match the current tenant and branch ID, then apply `branchFilter` to `branches.id`. |
| Warehouse-derived | Match ownership of the record and warehouse, then apply `warehouseBranchFilter` to `warehouses.branch_id`. |
| Parent-derived | Match ownership and exact parent membership, then inherit the established parent's scope. |
| System or tenant catalogue | Permit only the documented system records or records owned by the current tenant. Validate the catalogue ancestry where applicable. |
| Global catalogue | No tenant ownership predicate exists. Preserve catalogue existence and domain consistency checks. |
| Company-only operation | Preserve the existing company authorization gate and independently validate supplied relationships. |
| Workflow-specific | Use the established operation-specific branch rule while retaining tenant ownership of all participating records. |

A scoped user cannot use a branch-dependent reference with a missing or
unresolvable branch. A company user may use an otherwise valid unassigned
record where the existing business rules allow it.

## 3. Slice 1 reference kinds

All line numbers below refer to `src/lib/db/schema.ts`.

### Tenant-wide master records

| Reference kind | Table | Owner column | Scope column | Schema lines |
|---|---|---|---|---|
| `customer` | `customers` | `tenant_id` | None | 1329-1331 |
| `vehicle` | `vehicles` | `tenant_id` | None | 1459-1463 |
| `user` | `users` | `tenant_id` | None for identity | 834-849 |
| `costCenter` | `cost_centers` | `tenant_id` | None | 7016-7020 |
| `serviceType` | `service_types` | `tenant_id` | None | 2060-2063 |
| `item` | `items` | `tenant_id` | None | 1918-1931 |
| `insuranceCompany` | `insurance_companies` | `tenant_id` | None | 2348-2350 |
| `insuranceAssessor` | `insurance_assessors` | `tenant_id` | None | 2363-2366 |
| `estimateTemplate` | `estimate_templates` | `tenant_id` | None | 2505-2514 |
| `taxTemplate` | `tax_templates` | `tenant_id` | None | 7128-7130 |

`assignedTo` and `technicianId` identify `users.id`, as established at
lines 2111 and 2142. Do not interpret these values as account IDs or branch
assignment IDs.

An item's visibility as master data is independent from the availability of
its warehouse stock.

`insurance_assessors.insurance_company_id` identifies an optional related
company. Preserve existing assessor eligibility and association rules.

When a request supplies both an assessor and an insurance company, the pair is
one relationship. The kind `insuranceAssessorOfCompany`
(`{ id, insuranceCompanyId }`) requires the assessor to belong to the
authenticated tenant **and** to that company, so an assessor of another company
is refused exactly like an assessor of another tenant. The simple kind
`insuranceAssessor` stays for a request that supplies an assessor alone. The
kind was added with the slice 1 estimate callers (`insurance-estimates` POST and
`insurance-estimates/[id]` PUT) and is declared in
`contracts/reference-validation.md` §1.

`estimate_templates.items_template` is JSON containing line references.
Validate every copied inventory item and service type when applying a
template, including historical template content.

### Branch and document records

| Reference kind | Table | Owner column | Scope column or derivation | Schema lines |
|---|---|---|---|---|
| `activity` | `activities` | `tenant_id` | Existing hierarchy authorization | 866-868 |
| `branch` | `branches` | `tenant_id` | `id`, with `activity_id` for hierarchy | 885-888 |
| `warehouse` | `warehouses` | `tenant_id` | `branch_id` | 954-965 |
| `workOrder` | `work_orders` | `tenant_id` | `branch_id` | 2088-2116 |
| `appointment` | `appointments` | `tenant_id` | `branch_id` | 2307-2331 |
| `insuranceEstimate` | `insurance_estimates` | `tenant_id` | `warehouse_id` through `warehouses.branch_id` | 2375-2406 |
| `sale` | `sales` | `tenant_id` | `branch_id` | 2542-2555 |
| `payment` | `payments` | `tenant_id` | `branch_id`, and `sale_id` where required | 2778-2790 |
| `posOpeningEntry` | `pos_opening_entries` | `tenant_id` | `branch_id` | 1174-1183 |
| `warehouseStock` | `warehouse_stock` | `tenant_id` | `warehouse_id`, with expected `item_id` | 989-993 |
| `serialNumber` | `item_serial_numbers` | `tenant_id` | `warehouse_id`, with expected `item_id` | 4838-4842 |

The work order's branch stamp is authoritative for its existing operation.
When its warehouse is used for a new movement, preserve the existing
warehouse/branch agreement rules.

Insurance estimates derive their branch through the warehouse. An estimate
does not carry a direct `branch_id` in this schema.

### Child relationships

| Reference kind | Table | Owner column | Required membership and scope | Schema lines |
|---|---|---|---|---|
| `workOrderService` | `work_order_services` | `tenant_id` | `work_order_id`, scoped work order | 2133-2142 |
| `workOrderPart` | `work_order_parts` | `tenant_id` | `work_order_id`, scoped work order | 2145-2149 |
| `inspection` | `vehicle_inspections` | `tenant_id` | `work_order_id`, scoped work order | 2229-2234 |
| `inspectionResponse` | `inspection_responses` | `tenant_id` | `inspection_id`, then work order | 2249-2253 |
| `damageMark` | `inspection_damage_marks` | `tenant_id` | `inspection_id`, then work order | 2262-2266 |
| `inspectionPhoto` | `inspection_photos` | `tenant_id` | `inspection_id`, then work order | 2279-2299 |
| `estimateLine` | `insurance_estimate_items` | `tenant_id` | `estimate_id`, then estimate warehouse | 2423-2446 |
| `estimateRevision` | `insurance_estimate_revisions` | `tenant_id` | `estimate_id`, then estimate warehouse | 2452-2455 |
| `estimateLegacyAttachment` | `insurance_estimate_attachments` | `tenant_id` | `estimate_id` | 2518-2521 |
| `file` | `files` | `tenant_id` | Attachment type, parent, authoritative source scope and operation | 4991-5030 |

Additional membership rules:

- A work-order service or part cannot be selected through another work order
  in the same tenant.
- A damage mark and response associated with an inspection photo must both
  belong to the selected inspection.
- A checklist item must be reachable through the inspection's authorized
  template and category.
- An estimate adjustment or review line belongs to the target estimate.
- A file removed through an estimate must have `attached_to_type = 'estimate'`
  and the matching `attached_to_id`.
- A linked attachment retains its existing source-scope restrictions.
  `link_source_branch_id` can remain authoritative after source deletion.
- A recurring appointment child must belong to the requested parent through
  `parent_appointment_id`.

### System and tenant catalogues

| Reference kind | Table | Owner column | Parent or rule | Schema lines |
|---|---|---|---|---|
| `vehicleType` | `vehicle_types` | Nullable `tenant_id` | Documented system default or current tenant | 1432-1441 |
| `diagramView` | `vehicle_type_diagram_views` | Nullable `tenant_id` | Authorized `vehicle_type_id` | 1446-1455 |
| `inspectionTemplate` | `inspection_templates` | Nullable `tenant_id` | System default or current tenant, applicable vehicle type | 2190-2200 |
| `inspectionTemplateForVehicle` | `inspection_templates` | Nullable `tenant_id` | Available template whose `vehicle_type_id` is null or the type of the vehicle | 2190-2200 |
| `inspectionCategory` | `inspection_categories` | Nullable `tenant_id` | Authorized `template_id` | 2204-2210 |
| `checklistItem` | `inspection_checklist_items` | Nullable `tenant_id` | Authorized `category_id`, then expected template | 2215-2224 |

A nullable owner column is not a general exemption from isolation. Accept a
system row only when the catalogue's established semantics permit it and its
required ancestry is available.

An explicitly supplied inspection template has to apply to the vehicle of the
inspection (review round 1, R1-08). The kind
`inspectionTemplateForVehicle` (`{ id, vehicleTypeId }`) is available only
when the template is available to the caller and its `vehicle_type_id` is
null (it applies to every vehicle) or equals `vehicleTypeId`.
`vehicleTypeId: null` means the vehicle carries no vehicle type, so a
type-specific template is refused; a context value that is not a uuid is
refused and is never read as "no vehicle type". The kind is declared in
`contracts/reference-validation.md` §1.

The existing default inspection template selection explicitly permits a null
tenant at `src/app/api/work-orders/[id]/inspections/route.ts:149-166`.

### Genuinely global catalogues

| Catalogue | Table | Owner column | Rule | Schema lines |
|---|---|---|---|---|
| Vehicle make | `vehicle_makes` | None | Existing catalogue validity | 1417-1422 |
| Vehicle model | `vehicle_models` | None | Existing catalogue validity and `make_id` relationship | 1424-1429 |

Preserve the distinction between globally defined vehicle makes/models and
tenant-customizable vehicle types.

### Business identifiers outside tenant-reference validation

- Payment `reference` in
  `src/lib/validation/schemas/work-orders.ts:115-122`.
- Insurance policy number, claim number, assessor name and contact text in
  `src/lib/validation/schemas/insurance.ts:100-106`.
- External tax identifiers such as `customers.tax_id` and `suppliers.tax_id`
  at schema lines 1362 and 4517.
- Document numbers, notes, reasons, statuses and optimistic timestamps.

Continue applying their existing format and domain validation.

### Lock modes and locked ancestry (review round 1)

Every reference takes a row lock at its first read. The mode is the optional
`lock` of the reference, declared in
`contracts/reference-validation.md` §1:

| Mode | Requested by | Meaning |
|---|---|---|
| `share` (default) | A reference that is only read | The row cannot change owner, branch or parent while the operation runs |
| `update` | A caller that writes the row itself | The final lock is taken at the first read, so two concurrent operations never meet on a lock upgrade |

Rules:

- One batch of one table carries the strongest mode requested for that table,
  and its rows are locked in ascending id order.
- The parents of a child and the stock location an estimate reaches its branch
  through are locked with it, in tenant-filtered batched queries, and the
  scope is computed from the locked rows.
- A parent lock is `share` unless the caller also references the parent with
  `lock: 'update'`. Simple kinds are read before child kinds, so a parent a
  caller locks for update is locked before its children.
- A row of a shared catalogue (`tenant_id IS NULL`) is read without a lock:
  migration 0123 grants a shared row `SELECT` only, so a locking read would
  hide every system default. The rows of the current tenant are locked like
  every other tenant row, with their ancestors (`checklist item → category →
  template → vehicle type`).
- A caller that writes a row requests `lock: 'update'` in the first
  validation pass that references it, so no later pass of the same transaction
  upgrades a lock it already holds.

## 4. Reference kinds for later slices

The following schema inventory identifies the established ownership and
scope paths for the remaining delivery phases. Extend the shared union only
as the corresponding routes are implemented.

| Slice | Table and schema lines | Owner | Scope or parent |
|---|---|---|---|
| 2 | `suppliers` 4510-4519 | `tenant_id` | Tenant-wide |
| 2 | `categories` 1898-1902 | `tenant_id` | Tenant-wide, optional category parent |
| 2 | `payment_terms` 7224-7226, `payment_terms_templates` 7245-7247 | `tenant_id` | Tenant-wide |
| 2 | `payment_terms_template_items` 7260-7264 | `tenant_id` | Template and payment-term membership |
| 2 | `item_supplier_costs` 4690-4697 | `tenant_id` | Item and supplier membership |
| 2 | `modifier_groups` 2988-2990 | `tenant_id` | Existing master-data permissions |
| 2 | `part_compatibility` 2039-2044 | `tenant_id` | Tenant item, global make/model |
| 3 | `user_scopes` 918-923 | `tenant_id` | User and activity/branch membership, company administration |
| 3 | `user_warehouses` 979-983 | `tenant_id` | User and warehouse membership |
| 3 | `stock_movements` 2014-2027 | `tenant_id` | Direct `branch_id`, warehouse agreement |
| 3 | `stock_transfers` 1006-1014 | `tenant_id` | `from_branch_id`, `to_branch_id`, action-specific access |
| 3 | `stock_takes` 4769-4776 | `tenant_id` | Warehouse-derived |
| 3 | `item_batches` 4815-4827 | `tenant_id` | Warehouse-derived and expected item |
| 3 | `pos_profiles` 1078-1089 | `tenant_id` | Direct branch and warehouse agreement |
| 4 | `sale_items` 2676-2696 | `tenant_id` | Sale membership and applicable original line |
| 4 | `held_sales` 2887-2897 | `tenant_id` | Direct `branch_id` |
| 4 | `sales_orders` 6439-6456 | `tenant_id` | Warehouse-derived |
| 4 | `purchases` 4529-4560 | `tenant_id` | Direct `branch_id` |
| 4 | `purchase_items` 4577-4588, `purchase_payments` 4652-4655 | `tenant_id` | Purchase membership |
| 4 | `purchase_orders` 4595-4608 | `tenant_id` | Direct `branch_id` |
| 4 | `purchase_order_items` 4634-4646 | `tenant_id` | Purchase-order membership |
| 4 | `purchase_receipts` 4734-4740 | `tenant_id` | Warehouse-derived and purchase-order agreement |
| 4 | `purchase_receipt_items` 4753-4758 | `tenant_id` | Receipt and purchase-order line membership |
| 4 | `purchase_requisitions` 4882-4889, `supplier_quotations` 4928-4945 | `tenant_id` | Existing operation authorization and document relationships |
| 5 | `vehicle_inventory` 1501-1532 | `tenant_id` | Warehouse-derived |
| 5 | `vehicle_imports` 1709-1715 | `tenant_id` | Inventory vehicle, supplier and purchase order |
| 5 | `test_drives` 1553-1565, `trade_in_vehicles` 1581-1596 | `tenant_id` | Existing operation permissions and related vehicle/sale |
| 5 | `dealers` 1681-1691 | `tenant_id` | Preserve company-only classification |
| 5 | `document_comments` 2489-2499 | `tenant_id` | `document_comments.document_type` and `document_comments.document_id` identify the document |
| 5 | `activity_logs` 2467-2474 | `tenant_id` | `activity_logs.entity_type` identifies the kind. Resolve `activity_logs.entity_id` when present for a recognized relationship |
| 5 | `restaurant_orders` 3032-3061 | `tenant_id` | Direct `branch_id` |
| 5 | `kitchen_orders` 3089-3092 | `tenant_id` | Restaurant-order membership |
| 5 | `layaways` 3195-3203 | `tenant_id` | Existing company-only operation rules |

This classification is a planning inventory. The acceptance inventory must
still record each applicable method, its exact supplied relationships and
its test result before Ticket A closes.

### 3.x Slice 1 reference fields (analyze round 4)

| Field | References | Owner and scope rule | Null |
|---|---|---|---|
| `vehicle_inspections.template_id` | `inspection_templates.id` | same tenant | yes |
| `inspection_responses.checklist_item_id` | checklist item of the inspection's template | same tenant, item belongs to that template | no |
| `inspection_damage_marks.diagram_view_id` | diagram view of the vehicle type | same tenant or global vehicle-type catalogue, view belongs to that type | yes |
| `inspection_photos.damage_mark_id` | `inspection_damage_marks.id` | same tenant, mark belongs to the same inspection | yes |
| `inspection_photos.response_id` | `inspection_responses.id` | same tenant, response belongs to the same inspection | yes |
| `inspection_photos.file_id` | `files.id` | same tenant, file scope may not widen (1.9c.iv) | yes |
| `inspection_templates.vehicle_type_id` | `vehicle_types.id` | same tenant or global catalogue | yes |
| `insurance_estimates.insurance_company_id` | `insurance_companies.id` | same tenant | yes |
| `insurance_estimates.assessor_id` | `insurance_assessors.id` | same tenant, assessor belongs to that company when both set | yes |
| `insurance_estimates.work_order_id` | `work_orders.id` | same tenant and branch scope | yes |
| `insurance_estimates.work_order_ids` | `work_orders.id[]` | each: same tenant and branch scope | yes |
| `insurance_estimate_items.converted_to_work_order_id` | `work_orders.id` | same tenant and branch scope | yes |

## 5. Lifecycle and invariants

### Create

Validate the complete set of supplied and derived references before creating
the document or any dependent rows.

### Update

Preserve omitted relationships. Clear permitted optional relationships when
explicitly requested. Validate all supplied IDs and any existing relationships
used by the operation.

### Conversion

Lock the source document and establish the authoritative child set. Validate
the relationships copied or used by the conversion. Create the destination
and update the source together.

Insurance estimates may link multiple work orders through
`work_order_ids` while retaining `work_order_id` for compatibility.
See schema lines 2405-2406 and
`insurance-estimates/[id]/convert/route.ts:635-652`.

### Rejection

The affected transaction leaves no partial document, changed source,
consumed business counter, stock movement, payment, posting or notification
derived from the refused operation.

### Historical records

Existing unauthorized relationships are not repaired, deleted or rewritten
as a side effect of this feature.
