import { and, eq, inArray, isNull, or, type SQL } from 'drizzle-orm'
import {
  appointments,
  branches,
  costCenters,
  customers,
  estimateTemplates,
  files,
  insuranceAssessors,
  insuranceCompanies,
  insuranceEstimateItems,
  insuranceEstimates,
  inspectionCategories,
  inspectionChecklistItems,
  inspectionDamageMarks,
  inspectionPhotos,
  inspectionResponses,
  inspectionTemplates,
  items,
  payments,
  purchaseOrders,
  purchases,
  sales,
  serviceTypes,
  users,
  vehicleInspections,
  vehicleTypeDiagramViews,
  vehicleTypes,
  vehicles,
  warehouses,
  workOrderParts,
  workOrderServices,
  workOrders,
} from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { branchFilter, scopeOf, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import {
  BRANCH_PARENTED_ATTACHMENT_TYPES,
  PARENT_RESOLVED_ATTACHMENT_TYPES,
  isTenantWideAttachmentType,
  type AttachmentBranchInput,
} from '@/lib/files/attachment-access'
import { errorResponse } from '@/lib/errors/response'

/**
 * The transaction-compatible handle the validator needs: the caller's own
 * tenant transaction, so every availability check and every business write
 * share one transaction boundary.
 */
export type ReferenceDb = Pick<TenantDb, 'select'>

/** The kinds that carry no context: the id and the kind are the relationship. */
export type SimpleReferenceKind =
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

/**
 * The closed union of the relationships the shared validator understands.
 *
 * The union is closed on purpose: a caller names a kind, never a table, a
 * column, a tenant or a predicate, so a route cannot omit an ownership, scope
 * or parent requirement. Adding a kind means updating
 * `specs/007-tenant-scoped-references/contracts/reference-validation.md` §1,
 * `data-model.md` §3 and task T015 together.
 */
export type TenantReference =
  | { kind: SimpleReferenceKind; id: string }
  | { kind: 'workOrderPart' | 'workOrderService' | 'inspection'; id: string; workOrderId: string }
  | { kind: 'inspectionResponse' | 'damageMark' | 'inspectionPhoto'; id: string; inspectionId: string }
  | { kind: 'checklistItem'; id: string; templateId: string }
  | { kind: 'diagramView'; id: string; vehicleTypeId: string }
  | { kind: 'estimateLine' | 'estimateAttachment'; id: string; estimateId: string }
  | { kind: 'attachmentSource'; id: string; targetEstimateId: string }
  | { kind: 'payment'; id: string; saleId: string }
  // Added with the slice 1 callers of the estimate routes: an assessor may only
  // be stored next to the insurance company it belongs to (data-model §3.x).
  | { kind: 'insuranceAssessorOfCompany'; id: string; insuranceCompanyId: string }

/**
 * The refusal of an unavailable supplied reference.
 *
 * It carries no submitted identifier, no owner, no branch, no table name and
 * no database diagnostic: the public answer is produced by
 * `referenceErrorResponse` alone.
 */
export class ReferenceUnavailableError extends Error {
  constructor() {
    super('A supplied reference is not available to this request.')
    this.name = 'ReferenceUnavailableError'
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The id of a reference in its canonical form, or null when it is not a uuid. */
function normalizeId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.trim().toLowerCase()
  return UUID_PATTERN.test(id) ? id : null
}

/** The ids of the references of one kind, deduplicated, in a stable order. */
function idsOf(refs: readonly TenantReference[], kind: TenantReference['kind']): string[] {
  const ids = new Set<string>()
  for (const ref of refs) {
    if (ref.kind !== kind) continue
    const id = normalizeId(ref.id)
    if (id) ids.add(id)
  }
  return [...ids].sort()
}

/** `and(...)` over the predicates that exist. */
function allOf(...parts: Array<SQL | undefined>): SQL | undefined {
  const list = parts.filter((part): part is SQL => part !== undefined)
  if (list.length === 0) return undefined
  return and(...list) ?? undefined
}

/** The context field of a reference, in its canonical form. */
function contextOf(ref: TenantReference, field: string): string | null {
  const value = (ref as unknown as Record<string, unknown>)[field]
  return normalizeId(value)
}

/** The key that identifies one satisfied relationship. */
function keyOf(kind: string, id: string, context: string | null): string {
  return context === null ? `${kind}:${id}` : `${kind}:${id}:${context}`
}

/**
 * Asserts that every supplied relationship is available to this request.
 *
 * Availability means: the row exists, it belongs to the authenticated tenant,
 * it satisfies the effective branch scope where the kind is branch dependent,
 * and it belongs to the required parent where the kind is a child.
 *
 * One set-based query runs per participating reference table, so the query
 * count follows the number of tables and dependency stages, never the number
 * of document lines.
 *
 * @throws ReferenceUnavailableError when any relationship is unavailable
 */
export async function assertReferencesAvailable(
  tx: ReferenceDb,
  session: TenantSessionContext,
  refs: readonly TenantReference[],
): Promise<void> {
  if (refs.length === 0) return

  const tenantId = session?.user?.tenantId
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    // A missing request context is an internal failure, never a reference refusal.
    throw new Error('The tenant of this request was not established.')
  }

  // Fails closed through the existing loader: a request that never loaded its
  // scope is not a company-wide request.
  const scope = scopeOf(session as unknown as object)

  // A reference whose identifier is not a uuid can never match a row. It is
  // refused instead of being sent to the database, so a malformed value never
  // becomes a database error.
  for (const ref of refs) {
    if (!normalizeId(ref.id)) throw new ReferenceUnavailableError()
  }

  const available = new Set<string>()
  await loadSimpleKinds(tx, tenantId, scope, refs, available)
  await loadCatalogueKinds(tx, tenantId, scope, refs, available)
  await loadChildKinds(tx, tenantId, scope, refs, available)
  await loadAttachmentKinds(tx, tenantId, scope, refs, available)

  for (const ref of refs) {
    const id = normalizeId(ref.id) as string
    const context = contextKeyOf(ref)
    if (!available.has(keyOf(ref.kind, id, context))) {
      throw new ReferenceUnavailableError()
    }
  }
}

/** The context a reference must match, or null for a simple kind. */
function contextKeyOf(ref: TenantReference): string | null {
  switch (ref.kind) {
    case 'workOrderPart':
    case 'workOrderService':
    case 'inspection':
      return contextOf(ref, 'workOrderId')
    case 'inspectionResponse':
    case 'damageMark':
    case 'inspectionPhoto':
      return contextOf(ref, 'inspectionId')
    case 'checklistItem':
      return contextOf(ref, 'templateId')
    case 'diagramView':
      return contextOf(ref, 'vehicleTypeId')
    case 'estimateLine':
    case 'estimateAttachment':
      return contextOf(ref, 'estimateId')
    case 'attachmentSource':
      return contextOf(ref, 'targetEstimateId')
    case 'payment':
      return contextOf(ref, 'saleId')
    case 'insuranceAssessorOfCompany':
      return contextOf(ref, 'insuranceCompanyId')
    default:
      return null
  }
}

/**
 * The tenant-wide and branch-dependent kinds: one query per table, every row
 * locked FOR SHARE in a deterministic order so a referenced row cannot change
 * owner, branch or parent before the operation completes.
 */
async function loadSimpleKinds(
  tx: ReferenceDb,
  tenantId: string,
  scope: BranchScope,
  refs: readonly TenantReference[],
  available: Set<string>,
): Promise<void> {
  const customerIds = idsOf(refs, 'customer')
  if (customerIds.length > 0) {
    const rows = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.tenantId, tenantId), inArray(customers.id, customerIds)))
      .orderBy(customers.id)
      .for('share')
    for (const row of rows) available.add(keyOf('customer', row.id, null))
  }

  const vehicleIds = idsOf(refs, 'vehicle')
  if (vehicleIds.length > 0) {
    const rows = await tx
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.tenantId, tenantId), inArray(vehicles.id, vehicleIds)))
      .orderBy(vehicles.id)
      .for('share')
    for (const row of rows) available.add(keyOf('vehicle', row.id, null))
  }

  const userIds = idsOf(refs, 'user')
  if (userIds.length > 0) {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, userIds)))
      .orderBy(users.id)
      .for('share')
    for (const row of rows) available.add(keyOf('user', row.id, null))
  }

  const costCenterIds = idsOf(refs, 'costCenter')
  if (costCenterIds.length > 0) {
    const rows = await tx
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(and(eq(costCenters.tenantId, tenantId), inArray(costCenters.id, costCenterIds)))
      .orderBy(costCenters.id)
      .for('share')
    for (const row of rows) available.add(keyOf('costCenter', row.id, null))
  }

  const serviceTypeIds = idsOf(refs, 'serviceType')
  if (serviceTypeIds.length > 0) {
    const rows = await tx
      .select({ id: serviceTypes.id })
      .from(serviceTypes)
      .where(and(eq(serviceTypes.tenantId, tenantId), inArray(serviceTypes.id, serviceTypeIds)))
      .orderBy(serviceTypes.id)
      .for('share')
    for (const row of rows) available.add(keyOf('serviceType', row.id, null))
  }

  const itemIds = idsOf(refs, 'item')
  if (itemIds.length > 0) {
    const rows = await tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
      .orderBy(items.id)
      .for('share')
    for (const row of rows) available.add(keyOf('item', row.id, null))
  }

  const insuranceCompanyIds = idsOf(refs, 'insuranceCompany')
  if (insuranceCompanyIds.length > 0) {
    const rows = await tx
      .select({ id: insuranceCompanies.id })
      .from(insuranceCompanies)
      .where(and(eq(insuranceCompanies.tenantId, tenantId), inArray(insuranceCompanies.id, insuranceCompanyIds)))
      .orderBy(insuranceCompanies.id)
      .for('share')
    for (const row of rows) available.add(keyOf('insuranceCompany', row.id, null))
  }

  const assessorIds = idsOf(refs, 'insuranceAssessor')
  if (assessorIds.length > 0) {
    const rows = await tx
      .select({ id: insuranceAssessors.id })
      .from(insuranceAssessors)
      .where(and(eq(insuranceAssessors.tenantId, tenantId), inArray(insuranceAssessors.id, assessorIds)))
      .orderBy(insuranceAssessors.id)
      .for('share')
    for (const row of rows) available.add(keyOf('insuranceAssessor', row.id, null))
  }

  const assessorOfCompanyIds = idsOf(refs, 'insuranceAssessorOfCompany')
  if (assessorOfCompanyIds.length > 0) {
    const rows = await tx
      .select({ id: insuranceAssessors.id, companyId: insuranceAssessors.insuranceCompanyId })
      .from(insuranceAssessors)
      .where(and(eq(insuranceAssessors.tenantId, tenantId), inArray(insuranceAssessors.id, assessorOfCompanyIds)))
      .orderBy(insuranceAssessors.id)
      .for('share')
    for (const row of rows) {
      if (row.companyId) {
        available.add(keyOf('insuranceAssessorOfCompany', row.id, row.companyId))
      }
    }
  }

  const templateIds = idsOf(refs, 'estimateTemplate')
  if (templateIds.length > 0) {
    const rows = await tx
      .select({ id: estimateTemplates.id })
      .from(estimateTemplates)
      .where(and(eq(estimateTemplates.tenantId, tenantId), inArray(estimateTemplates.id, templateIds)))
      .orderBy(estimateTemplates.id)
      .for('share')
    for (const row of rows) available.add(keyOf('estimateTemplate', row.id, null))
  }

  // A stock location is branch dependent: the stamp of the row answers the scope.
  const warehouseIds = idsOf(refs, 'warehouse')
  if (warehouseIds.length > 0) {
    const rows = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(
        allOf(
          eq(warehouses.tenantId, tenantId),
          inArray(warehouses.id, warehouseIds),
          branchFilter(scope, warehouses.branchId),
        ),
      )
      .orderBy(warehouses.id)
      .for('share')
    for (const row of rows) available.add(keyOf('warehouse', row.id, null))
  }

  const branchIds = idsOf(refs, 'branch')
  if (branchIds.length > 0) {
    const rows = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(allOf(eq(branches.tenantId, tenantId), inArray(branches.id, branchIds), branchFilter(scope, branches.id)))
      .orderBy(branches.id)
      .for('share')
    for (const row of rows) available.add(keyOf('branch', row.id, null))
  }

  const workOrderIds = idsOf(refs, 'workOrder')
  if (workOrderIds.length > 0) {
    const rows = await tx
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(
        allOf(
          eq(workOrders.tenantId, tenantId),
          inArray(workOrders.id, workOrderIds),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(workOrders.id)
      .for('share')
    for (const row of rows) available.add(keyOf('workOrder', row.id, null))
  }

  const appointmentIds = idsOf(refs, 'appointment')
  if (appointmentIds.length > 0) {
    const rows = await tx
      .select({ id: appointments.id })
      .from(appointments)
      .where(
        allOf(
          eq(appointments.tenantId, tenantId),
          inArray(appointments.id, appointmentIds),
          branchFilter(scope, appointments.branchId),
        ),
      )
      .orderBy(appointments.id)
      .for('share')
    for (const row of rows) available.add(keyOf('appointment', row.id, null))
  }

  const saleIds = idsOf(refs, 'sale')
  if (saleIds.length > 0) {
    const rows = await tx
      .select({ id: sales.id })
      .from(sales)
      .where(allOf(eq(sales.tenantId, tenantId), inArray(sales.id, saleIds), branchFilter(scope, sales.branchId)))
      .orderBy(sales.id)
      .for('share')
    for (const row of rows) available.add(keyOf('sale', row.id, null))
  }

  // An estimate carries no branch: it reaches its branch through its stock location.
  const estimateIds = idsOf(refs, 'insuranceEstimate')
  if (estimateIds.length > 0) {
    const rows = await tx
      .select({ id: insuranceEstimates.id })
      .from(insuranceEstimates)
      .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
      .where(
        allOf(
          eq(insuranceEstimates.tenantId, tenantId),
          inArray(insuranceEstimates.id, estimateIds),
          warehouseBranchFilter(scope, warehouses.branchId),
        ),
      )
      .orderBy(insuranceEstimates.id)
      .for('share', { of: insuranceEstimates })
    for (const row of rows) available.add(keyOf('insuranceEstimate', row.id, null))
  }
}

/**
 * The catalogues whose owner column is nullable: a row of the current tenant,
 * or a documented system row whose required ancestry is available.
 *
 * These five tables are read WITHOUT a row lock on purpose. `SELECT ... FOR
 * SHARE` applies the UPDATE policies of the table, and the policy of a shared
 * row (`tenant_id IS NULL`) is SELECT-only (migration 0123): a locking read
 * would hide every system default from the caller. The rows of these tables
 * are catalogues the privileged seed owns, so a caller cannot change their
 * owner, branch or parent during the operation.
 */
async function loadCatalogueKinds(
  tx: ReferenceDb,
  tenantId: string,
  scope: BranchScope,
  refs: readonly TenantReference[],
  available: Set<string>,
): Promise<void> {
  const vehicleTypeIds = idsOf(refs, 'vehicleType')
  if (vehicleTypeIds.length > 0) {
    const rows = await tx
      .select({ id: vehicleTypes.id })
      .from(vehicleTypes)
      .where(
        and(
          inArray(vehicleTypes.id, vehicleTypeIds),
          or(eq(vehicleTypes.tenantId, tenantId), and(isNull(vehicleTypes.tenantId), eq(vehicleTypes.isSystemDefault, true))),
        ),
      )
      .orderBy(vehicleTypes.id)
    for (const row of rows) available.add(keyOf('vehicleType', row.id, null))
  }

  const inspectionTemplateIds = idsOf(refs, 'inspectionTemplate')
  if (inspectionTemplateIds.length > 0) {
    const rows = await tx
      .select({ id: inspectionTemplates.id, vehicleTypeId: inspectionTemplates.vehicleTypeId })
      .from(inspectionTemplates)
      .where(
        and(
          inArray(inspectionTemplates.id, inspectionTemplateIds),
          or(eq(inspectionTemplates.tenantId, tenantId), isNull(inspectionTemplates.tenantId)),
        ),
      )
      .orderBy(inspectionTemplates.id)

    // The ancestry of a template is its vehicle type: a template of a vehicle
    // type the caller may not use is not available.
    const parentIds = [...new Set(rows.map((row) => row.vehicleTypeId).filter((id): id is string => typeof id === 'string'))]
    const usableParents = new Set<string>()
    if (parentIds.length > 0) {
      const parents = await tx
        .select({ id: vehicleTypes.id })
        .from(vehicleTypes)
        .where(
          and(
            inArray(vehicleTypes.id, parentIds),
            or(eq(vehicleTypes.tenantId, tenantId), and(isNull(vehicleTypes.tenantId), eq(vehicleTypes.isSystemDefault, true))),
          ),
        )
      for (const parent of parents) usableParents.add(parent.id)
    }

    for (const row of rows) {
      if (row.vehicleTypeId && !usableParents.has(row.vehicleTypeId)) continue
      available.add(keyOf('inspectionTemplate', row.id, null))
    }
  }

  const diagramViewIds = idsOf(refs, 'diagramView')
  if (diagramViewIds.length > 0) {
    const rows = await tx
      .select({
        id: vehicleTypeDiagramViews.id,
        vehicleTypeId: vehicleTypeDiagramViews.vehicleTypeId,
        tenantId: vehicleTypeDiagramViews.tenantId,
      })
      .from(vehicleTypeDiagramViews)
      .where(
        and(
          inArray(vehicleTypeDiagramViews.id, diagramViewIds),
          or(eq(vehicleTypeDiagramViews.tenantId, tenantId), isNull(vehicleTypeDiagramViews.tenantId)),
        ),
      )
      .orderBy(vehicleTypeDiagramViews.id)

    // A diagram view is available only through the vehicle type it belongs to.
    const parentIds = [...new Set(rows.map((row) => row.vehicleTypeId))]
    const usableParents = new Set<string>()
    if (parentIds.length > 0) {
      const parents = await tx
        .select({ id: vehicleTypes.id })
        .from(vehicleTypes)
        .where(
          and(
            inArray(vehicleTypes.id, parentIds),
            or(eq(vehicleTypes.tenantId, tenantId), and(isNull(vehicleTypes.tenantId), eq(vehicleTypes.isSystemDefault, true))),
          ),
        )
      for (const parent of parents) usableParents.add(parent.id)
    }

    for (const row of rows) {
      if (!usableParents.has(row.vehicleTypeId)) continue
      available.add(keyOf('diagramView', row.id, row.vehicleTypeId))
    }
  }

  const checklistItemIds = idsOf(refs, 'checklistItem')
  if (checklistItemIds.length > 0) {
    // A checklist item is reachable only through a category of the expected template.
    const rows = await tx
      .select({
        id: inspectionChecklistItems.id,
        templateId: inspectionCategories.templateId,
      })
      .from(inspectionChecklistItems)
      .innerJoin(inspectionCategories, eq(inspectionChecklistItems.categoryId, inspectionCategories.id))
      .where(
        and(
          inArray(inspectionChecklistItems.id, checklistItemIds),
          or(eq(inspectionChecklistItems.tenantId, tenantId), isNull(inspectionChecklistItems.tenantId)),
        ),
      )
      .orderBy(inspectionChecklistItems.id)

    const templateIds = [...new Set(rows.map((row) => row.templateId))]
    const usableTemplates = new Set<string>()
    if (templateIds.length > 0) {
      const templates = await tx
        .select({ id: inspectionTemplates.id })
        .from(inspectionTemplates)
        .where(
          and(
            inArray(inspectionTemplates.id, templateIds),
            or(eq(inspectionTemplates.tenantId, tenantId), isNull(inspectionTemplates.tenantId)),
          ),
        )
      for (const template of templates) usableTemplates.add(template.id)
    }

    for (const row of rows) {
      if (!usableTemplates.has(row.templateId)) continue
      available.add(keyOf('checklistItem', row.id, row.templateId))
    }
  }
}

/** The kinds that must belong to an exact parent, and inherit its scope. */
async function loadChildKinds(
  tx: ReferenceDb,
  tenantId: string,
  scope: BranchScope,
  refs: readonly TenantReference[],
  available: Set<string>,
): Promise<void> {
  const partIds = idsOf(refs, 'workOrderPart')
  if (partIds.length > 0) {
    const rows = await tx
      .select({ id: workOrderParts.id, workOrderId: workOrderParts.workOrderId })
      .from(workOrderParts)
      .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(workOrderParts.tenantId, tenantId),
          inArray(workOrderParts.id, partIds),
          eq(workOrders.tenantId, tenantId),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(workOrderParts.id)
      .for('share', { of: workOrderParts })
    for (const row of rows) available.add(keyOf('workOrderPart', row.id, row.workOrderId))
  }

  const serviceIds = idsOf(refs, 'workOrderService')
  if (serviceIds.length > 0) {
    const rows = await tx
      .select({ id: workOrderServices.id, workOrderId: workOrderServices.workOrderId })
      .from(workOrderServices)
      .innerJoin(workOrders, eq(workOrderServices.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(workOrderServices.tenantId, tenantId),
          inArray(workOrderServices.id, serviceIds),
          eq(workOrders.tenantId, tenantId),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(workOrderServices.id)
      .for('share', { of: workOrderServices })
    for (const row of rows) available.add(keyOf('workOrderService', row.id, row.workOrderId))
  }

  const inspectionIds = idsOf(refs, 'inspection')
  if (inspectionIds.length > 0) {
    const rows = await tx
      .select({ id: vehicleInspections.id, workOrderId: vehicleInspections.workOrderId })
      .from(vehicleInspections)
      .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(vehicleInspections.tenantId, tenantId),
          inArray(vehicleInspections.id, inspectionIds),
          eq(workOrders.tenantId, tenantId),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(vehicleInspections.id)
      .for('share', { of: vehicleInspections })
    for (const row of rows) available.add(keyOf('inspection', row.id, row.workOrderId))
  }

  const responseIds = idsOf(refs, 'inspectionResponse')
  if (responseIds.length > 0) {
    const rows = await tx
      .select({ id: inspectionResponses.id, inspectionId: inspectionResponses.inspectionId })
      .from(inspectionResponses)
      .innerJoin(vehicleInspections, eq(inspectionResponses.inspectionId, vehicleInspections.id))
      .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(inspectionResponses.tenantId, tenantId),
          inArray(inspectionResponses.id, responseIds),
          eq(vehicleInspections.tenantId, tenantId),
          eq(workOrders.tenantId, tenantId),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(inspectionResponses.id)
      .for('share', { of: inspectionResponses })
    for (const row of rows) available.add(keyOf('inspectionResponse', row.id, row.inspectionId))
  }

  const markIds = idsOf(refs, 'damageMark')
  if (markIds.length > 0) {
    const rows = await tx
      .select({ id: inspectionDamageMarks.id, inspectionId: inspectionDamageMarks.inspectionId })
      .from(inspectionDamageMarks)
      .innerJoin(vehicleInspections, eq(inspectionDamageMarks.inspectionId, vehicleInspections.id))
      .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(inspectionDamageMarks.tenantId, tenantId),
          inArray(inspectionDamageMarks.id, markIds),
          eq(vehicleInspections.tenantId, tenantId),
          eq(workOrders.tenantId, tenantId),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(inspectionDamageMarks.id)
      .for('share', { of: inspectionDamageMarks })
    for (const row of rows) available.add(keyOf('damageMark', row.id, row.inspectionId))
  }

  const photoIds = idsOf(refs, 'inspectionPhoto')
  if (photoIds.length > 0) {
    const rows = await tx
      .select({ id: inspectionPhotos.id, inspectionId: inspectionPhotos.inspectionId })
      .from(inspectionPhotos)
      .innerJoin(vehicleInspections, eq(inspectionPhotos.inspectionId, vehicleInspections.id))
      .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(inspectionPhotos.tenantId, tenantId),
          inArray(inspectionPhotos.id, photoIds),
          eq(vehicleInspections.tenantId, tenantId),
          eq(workOrders.tenantId, tenantId),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(inspectionPhotos.id)
      .for('share', { of: inspectionPhotos })
    for (const row of rows) available.add(keyOf('inspectionPhoto', row.id, row.inspectionId))
  }

  const estimateLineIds = idsOf(refs, 'estimateLine')
  if (estimateLineIds.length > 0) {
    const rows = await tx
      .select({ id: insuranceEstimateItems.id, estimateId: insuranceEstimateItems.estimateId })
      .from(insuranceEstimateItems)
      .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
      .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
      .where(
        allOf(
          eq(insuranceEstimateItems.tenantId, tenantId),
          inArray(insuranceEstimateItems.id, estimateLineIds),
          eq(insuranceEstimates.tenantId, tenantId),
          warehouseBranchFilter(scope, warehouses.branchId),
        ),
      )
      .orderBy(insuranceEstimateItems.id)
      .for('share', { of: insuranceEstimateItems })
    for (const row of rows) available.add(keyOf('estimateLine', row.id, row.estimateId))
  }

  const paymentIds = idsOf(refs, 'payment')
  if (paymentIds.length > 0) {
    const rows = await tx
      .select({ id: payments.id, saleId: payments.saleId })
      .from(payments)
      .where(
        allOf(
          eq(payments.tenantId, tenantId),
          inArray(payments.id, paymentIds),
          branchFilter(scope, payments.branchId),
        ),
      )
      .orderBy(payments.id)
      .for('share')
    for (const row of rows) available.add(keyOf('payment', row.id, row.saleId))
  }
}

/**
 * The attachment kinds: an estimate attachment is a row of the unified files
 * table that is attached to the estimate, and a link source is a row whose
 * own source scope may not widen the scope of the caller.
 */
async function loadAttachmentKinds(
  tx: ReferenceDb,
  tenantId: string,
  scope: BranchScope,
  refs: readonly TenantReference[],
  available: Set<string>,
): Promise<void> {
  const attachmentIds = idsOf(refs, 'estimateAttachment')
  if (attachmentIds.length > 0) {
    const rows = await tx
      .select({ id: files.id, attachedToId: files.attachedToId })
      .from(files)
      .innerJoin(insuranceEstimates, eq(files.attachedToId, insuranceEstimates.id))
      .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
      .where(
        allOf(
          eq(files.tenantId, tenantId),
          eq(files.attachedToType, 'estimate'),
          inArray(files.id, attachmentIds),
          eq(insuranceEstimates.tenantId, tenantId),
          warehouseBranchFilter(scope, warehouses.branchId),
        ),
      )
      .orderBy(files.id)
      .for('share', { of: files })
    for (const row of rows) {
      if (row.attachedToId) available.add(keyOf('estimateAttachment', row.id, row.attachedToId))
    }
  }

  const sourceIds = idsOf(refs, 'attachmentSource')
  if (sourceIds.length > 0) {
    const rows = await tx
      .select({
        id: files.id,
        attachedToType: files.attachedToType,
        attachedToId: files.attachedToId,
        branchId: files.branchId,
        linkedFromFileId: files.linkedFromFileId,
        linkSourceBranchId: files.linkSourceBranchId,
      })
      .from(files)
      .where(and(eq(files.tenantId, tenantId), inArray(files.id, sourceIds)))
      .orderBy(files.id)
      .for('share')

    // The parents of the rows whose branch is not answered by the row itself
    // are resolved in one query per document type.
    const needsParent = rows.filter((row) => {
      const type = row.attachedToType ?? null
      if (!type || !(BRANCH_PARENTED_ATTACHMENT_TYPES as readonly string[]).includes(type)) return false
      if (row.linkSourceBranchId) return false
      const stampIsAuthoritative =
        typeof row.branchId === 'string' &&
        row.branchId.length > 0 &&
        (!(PARENT_RESOLVED_ATTACHMENT_TYPES as readonly string[]).includes(type) || Boolean(row.linkedFromFileId))
      return !stampIsAuthoritative && Boolean(row.attachedToId)
    })

    const parentBranch = await loadParentBranches(tx, tenantId, needsParent)

    for (const row of rows) {
      const resolution = resolveRowBranch(row, parentBranch)
      if (resolution === 'unavailable') continue
      if (resolution === 'company-only' && scope.mode !== 'company') continue
      if (
        typeof resolution === 'object' &&
        scope.mode === 'scoped' &&
        !scope.branchIds.includes(resolution.branchId)
      ) {
        continue
      }
      // The target estimate names the destination; the source row is keyed by
      // its own id, and the destination is authorized by the route itself.
      for (const ref of refs) {
        if (ref.kind !== 'attachmentSource') continue
        if (normalizeId(ref.id) !== row.id) continue
        const target = contextOf(ref, 'targetEstimateId')
        if (target) available.add(keyOf('attachmentSource', row.id, target))
      }
    }
  }
}

/** The branch of the parent documents of the attachment rows that need one. */
async function loadParentBranches(
  tx: ReferenceDb,
  tenantId: string,
  rows: Array<{ attachedToType: string | null; attachedToId: string | null }>,
): Promise<Map<string, string | null>> {
  const byType = new Map<string, Set<string>>()
  for (const row of rows) {
    if (!row.attachedToType || !row.attachedToId) continue
    const set = byType.get(row.attachedToType) ?? new Set<string>()
    set.add(row.attachedToId)
    byType.set(row.attachedToType, set)
  }

  const branches = new Map<string, string | null>()
  for (const [type, ids] of byType) {
    const list = [...ids].sort()
    if (type === 'work_order') {
      const found = await tx
        .select({ id: workOrders.id, branchId: workOrders.branchId })
        .from(workOrders)
        .where(and(eq(workOrders.tenantId, tenantId), inArray(workOrders.id, list)))
      for (const row of found) branches.set(`work_order:${row.id}`, row.branchId ?? null)
    } else if (type === 'purchase') {
      const found = await tx
        .select({ id: purchases.id, branchId: purchases.branchId })
        .from(purchases)
        .where(and(eq(purchases.tenantId, tenantId), inArray(purchases.id, list)))
      for (const row of found) branches.set(`purchase:${row.id}`, row.branchId ?? null)
    } else if (type === 'purchase-order') {
      const found = await tx
        .select({ id: purchaseOrders.id, branchId: purchaseOrders.branchId })
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.tenantId, tenantId), inArray(purchaseOrders.id, list)))
      for (const row of found) branches.set(`purchase-order:${row.id}`, row.branchId ?? null)
    } else if (type === 'inspection') {
      const found = await tx
        .select({ id: vehicleInspections.id, branchId: workOrders.branchId })
        .from(vehicleInspections)
        .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
        .where(and(eq(vehicleInspections.tenantId, tenantId), inArray(vehicleInspections.id, list)))
      for (const row of found) branches.set(`inspection:${row.id}`, row.branchId ?? null)
    } else if (type === 'estimate') {
      const found = await tx
        .select({ id: insuranceEstimates.id, branchId: warehouses.branchId })
        .from(insuranceEstimates)
        .innerJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
        .where(and(eq(insuranceEstimates.tenantId, tenantId), inArray(insuranceEstimates.id, list)))
      for (const row of found) branches.set(`estimate:${row.id}`, row.branchId ?? null)
    }
  }
  return branches
}

/**
 * The branch an attachment row belongs to, with the semantics of
 * `resolveAttachmentBranch`: the durable source stamp of a linked row first,
 * then the stamp of the upload, then the parent document.
 */
function resolveRowBranch(
  row: AttachmentBranchInput,
  parentBranch: Map<string, string | null>,
): { kind: 'branch'; branchId: string } | 'company-only' | 'tenant-wide' | 'unavailable' {
  const type = row.attachedToType ?? null

  if (!type || !(BRANCH_PARENTED_ATTACHMENT_TYPES as readonly string[]).includes(type)) {
    return isTenantWideAttachmentType(type) ? 'tenant-wide' : 'company-only'
  }

  if (typeof row.linkSourceBranchId === 'string' && row.linkSourceBranchId.length > 0) {
    return { kind: 'branch', branchId: row.linkSourceBranchId }
  }

  const stampIsAuthoritative =
    typeof row.branchId === 'string' &&
    row.branchId.length > 0 &&
    (!(PARENT_RESOLVED_ATTACHMENT_TYPES as readonly string[]).includes(type) || Boolean(row.linkedFromFileId))

  if (stampIsAuthoritative) {
    return { kind: 'branch', branchId: row.branchId as string }
  }

  if (!row.attachedToId) return 'company-only'

  const key = `${type}:${row.attachedToId}`
  if (!parentBranch.has(key)) return 'unavailable'
  const branchId = parentBranch.get(key)
  if (!branchId) return 'company-only'
  return { kind: 'branch', branchId }
}

/**
 * The public answer of an unavailable supplied reference.
 *
 * Returns null for every other error, so the existing handler keeps its own
 * contract for authentication, authorization, hierarchy, malformed input and
 * unrelated failures.
 */
export function referenceErrorResponse(request: Request, error: unknown): Response | null {
  if (!(error instanceof ReferenceUnavailableError)) return null

  return errorResponse(
    request,
    { error: 'Validation failed' },
    { status: 400, issue: { code: 'VALIDATION_FAILED' } },
  )
}
