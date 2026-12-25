import { and, eq, getTableColumns, inArray, isNull, type SQL } from 'drizzle-orm'
import {
  appointments,
  branches,
  categories,
  kitchenStations,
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
import { branchFilter, scopeOf, type BranchScope } from '@/lib/branches/scope'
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
  | 'category'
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
 * How strongly a reference is locked at its first read.
 *
 * `share` (the default) keeps the row from changing owner, branch or parent
 * while the operation runs. `update` is the lock a caller asks for when the
 * operation itself writes the row: the final lock is then taken at the first
 * read of that row, so two concurrent operations never meet on a lock upgrade
 * (FOR SHARE followed by FOR UPDATE), which PostgreSQL resolves by aborting
 * one of the two transactions.
 */
export type ReferenceLockMode = 'share' | 'update'

/**
 * The closed union of the relationships the shared validator understands.
 *
 * The union is closed on purpose: a caller names a kind, never a table, a
 * column, a tenant or a predicate, so a route cannot omit an ownership, scope
 * or parent requirement. Adding a kind means updating
 * `specs/007-tenant-scoped-references/contracts/reference-validation.md` §1,
 * `data-model.md` §3 and task T015 together.
 *
 * `lock` is the mode of the row lock the reference takes (see
 * `ReferenceLockMode`). A caller that writes a row it also references asks
 * for `'update'`; every other caller omits it.
 */
export type TenantReference =
  | { kind: SimpleReferenceKind; id: string; lock?: ReferenceLockMode }
  | { kind: 'kitchenStation'; id: string; branchId: string; lock?: ReferenceLockMode }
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
  | { kind: 'checklistItem'; id: string; templateId: string; lock?: ReferenceLockMode }
  | { kind: 'diagramView'; id: string; vehicleTypeId: string; lock?: ReferenceLockMode }
  | { kind: 'estimateLine' | 'estimateAttachment'; id: string; estimateId: string; lock?: ReferenceLockMode }
  | { kind: 'attachmentSource'; id: string; targetEstimateId: string; lock?: ReferenceLockMode }
  | { kind: 'payment'; id: string; saleId: string; lock?: ReferenceLockMode }
  // Added with the slice 1 callers of the estimate routes: an assessor may only
  // be stored next to the insurance company it belongs to (data-model §3.x).
  | { kind: 'insuranceAssessorOfCompany'; id: string; insuranceCompanyId: string; lock?: ReferenceLockMode }
  // Review round 1, R1-08: an explicitly supplied inspection template has to
  // apply to the vehicle of the inspection. A template that names no vehicle
  // type applies to every vehicle; a template of another vehicle type does
  // not. `vehicleTypeId` is the type of the vehicle, or null when the vehicle
  // carries none.
  | { kind: 'inspectionTemplateForVehicle'; id: string; vehicleTypeId: string | null; vehicleTypeIds?: readonly string[]; lock?: ReferenceLockMode }

/** The row of the table a reference kind reads, as the caller may reuse it. */
export type LockedReferenceRow = {
  customer: typeof customers.$inferSelect
  vehicle: typeof vehicles.$inferSelect
  warehouse: typeof warehouses.$inferSelect
  branch: typeof branches.$inferSelect
  user: typeof users.$inferSelect
  costCenter: typeof costCenters.$inferSelect
  serviceType: typeof serviceTypes.$inferSelect
  item: typeof items.$inferSelect
  category: typeof categories.$inferSelect
  kitchenStation: typeof kitchenStations.$inferSelect
  insuranceCompany: typeof insuranceCompanies.$inferSelect
  insuranceAssessor: typeof insuranceAssessors.$inferSelect
  insuranceAssessorOfCompany: typeof insuranceAssessors.$inferSelect
  estimateTemplate: typeof estimateTemplates.$inferSelect
  inspectionTemplate: typeof inspectionTemplates.$inferSelect
  inspectionTemplateForVehicle: typeof inspectionTemplates.$inferSelect
  vehicleType: typeof vehicleTypes.$inferSelect
  workOrder: typeof workOrders.$inferSelect
  appointment: typeof appointments.$inferSelect
  insuranceEstimate: typeof insuranceEstimates.$inferSelect
  sale: typeof sales.$inferSelect
  workOrderPart: typeof workOrderParts.$inferSelect
  workOrderService: typeof workOrderServices.$inferSelect
  inspection: typeof vehicleInspections.$inferSelect
  inspectionResponse: typeof inspectionResponses.$inferSelect
  damageMark: typeof inspectionDamageMarks.$inferSelect
  inspectionPhoto: typeof inspectionPhotos.$inferSelect
  checklistItem: typeof inspectionChecklistItems.$inferSelect
  diagramView: typeof vehicleTypeDiagramViews.$inferSelect
  estimateLine: typeof insuranceEstimateItems.$inferSelect
  estimateAttachment: typeof files.$inferSelect
  attachmentSource: typeof files.$inferSelect
  payment: typeof payments.$inferSelect
}

/**
 * The rows `lockReferences` read and locked, for the caller that reuses them.
 *
 * A row of a shared catalogue (`tenant_id IS NULL`) is read without a lock
 * (migration 0123), every other row is locked with the mode of its reference.
 */
export interface LockedReferences {
  /** The row of one reference, or undefined when no row was read for it. */
  row<K extends keyof LockedReferenceRow>(kind: K, id: string): LockedReferenceRow[K] | undefined
}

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

/**
 * The id of a reference in its canonical form, or null when it is not a uuid.
 *
 * A caller that matches a supplied id against the rows of the database has to
 * use this form for the match: a uuid is stored in lower case, so a request
 * that spells it in another case names the same row.
 */
export function normalizeReferenceId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.trim().toLowerCase()
  return UUID_PATTERN.test(id) ? id : null
}

/** The ids of the references of one kind, deduplicated, in a stable order. */
function idsOf(refs: readonly TenantReference[], kind: TenantReference['kind']): string[] {
  const ids = new Set<string>()
  for (const ref of refs) {
    if (ref.kind !== kind) continue
    const id = normalizeReferenceId(ref.id)
    if (id) ids.add(id)
  }
  return [...ids].sort()
}

/** The ids of a list of rows, deduplicated, in a stable order. */
function uniqueIds(values: ReadonlyArray<string | null | undefined>): string[] {
  const ids = new Set<string>()
  for (const value of values) {
    if (typeof value === 'string' && value.length > 0) ids.add(value)
  }
  return [...ids].sort()
}

/** `and(...)` over the predicates that exist. */
function allOf(...parts: Array<SQL | undefined>): SQL | undefined {
  const list = parts.filter((part): part is SQL => part !== undefined)
  if (list.length === 0) return undefined
  return and(...list) ?? undefined
}

/**
 * The strongest mode the references of these kinds ask for.
 *
 * One batch of one table carries one lock mode: a batch that holds a row the
 * caller writes locks the whole batch for update, so no transaction ever
 * upgrades a lock it already holds.
 */
function modeOf(
  refs: readonly TenantReference[],
  ...kinds: ReadonlyArray<TenantReference['kind']>
): ReferenceLockMode {
  for (const ref of refs) {
    if (!kinds.includes(ref.kind)) continue
    if (ref.lock === 'update') return 'update'
  }
  return 'share'
}

/** The context field of a reference, in its canonical form. */
function contextOf(ref: TenantReference, field: string): string | null {
  const value = (ref as unknown as Record<string, unknown>)[field]
  return normalizeReferenceId(value)
}

/** The key that identifies one satisfied relationship. */
function keyOf(kind: string, id: string, context: string | null): string {
  return context === null ? `${kind}:${id}` : `${kind}:${id}:${context}`
}

/** True when a branch is inside the scope of the person. */
function inScope(scope: BranchScope, branchId: string | null | undefined): boolean {
  if (scope.mode === 'company') return true
  if (typeof branchId !== 'string') return false
  return scope.branchIds.includes(branchId)
}

/** What one validation run accumulates. */
interface LoadContext {
  tx: ReferenceDb
  tenantId: string
  scope: BranchScope
  refs: readonly TenantReference[]
  available: Set<string>
  rows: Map<string, unknown>
}

/** Records one satisfied relationship and the row that satisfied it. */
function offer(
  ctx: LoadContext,
  kind: TenantReference['kind'],
  id: string,
  context: string | null,
  row: unknown,
): void {
  ctx.available.add(keyOf(kind, id, context))
  ctx.rows.set(`${kind}:${id}`, row)
}

/**
 * Locks every supplied relationship and answers the rows it locked.
 *
 * Availability means: the row exists, it belongs to the authenticated tenant,
 * it satisfies the effective branch scope where the kind is branch dependent,
 * and it belongs to the required parent where the kind is a child.
 *
 * One set-based query runs per participating table, so the query count
 * follows the number of tables and dependency stages, never the number of
 * document lines. Every row that decides the ownership, the scope or the
 * parentage of a reference is locked with it: the leaf, the parents and the
 * stock location an estimate reaches its branch through.
 *
 * @throws ReferenceUnavailableError when any relationship is unavailable
 */
export async function lockReferences(
  tx: ReferenceDb,
  session: TenantSessionContext,
  refs: readonly TenantReference[],
): Promise<LockedReferences> {
  const rows = new Map<string, unknown>()
  const rowOf = <K extends keyof LockedReferenceRow>(kind: K, id: string): LockedReferenceRow[K] | undefined => {
    const normalized = normalizeReferenceId(id)
    if (!normalized) return undefined
    return rows.get(`${kind}:${normalized}`) as LockedReferenceRow[K] | undefined
  }

  if (refs.length === 0) return { row: rowOf }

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
    if (!normalizeReferenceId(ref.id)) throw new ReferenceUnavailableError()
    if (ref.kind === 'inspectionTemplateForVehicle') vehicleTypeContextsOf(ref)
  }

  const ctx: LoadContext = { tx, tenantId, scope, refs, available: new Set<string>(), rows }

  await loadSimpleKinds(ctx)
  await loadCatalogueKinds(ctx)
  await loadChildKinds(ctx)
  await loadAttachmentKinds(ctx)

  for (const ref of refs) {
    const id = normalizeReferenceId(ref.id) as string
    if (ref.kind === 'inspectionTemplateForVehicle') {
      const contexts = vehicleTypeContextsOf(ref)
      // A template of the type of the vehicle applies to it, and so does a
      // template of a type that describes the same type of vehicle.
      if (contexts.some((context) => ctx.available.has(keyOf(ref.kind, id, context)))) continue
      // A template that names no vehicle type applies to every vehicle.
      if (ctx.available.has(keyOf(ref.kind, id, null))) continue
      throw new ReferenceUnavailableError()
    }
    const context = contextKeyOf(ref)
    if (!ctx.available.has(keyOf(ref.kind, id, context))) {
      throw new ReferenceUnavailableError()
    }
  }

  return { row: rowOf }
}

/**
 * Asserts that every supplied relationship is available to this request.
 *
 * The void-returning form of `lockReferences`, for the callers that only
 * need the refusal.
 *
 * @throws ReferenceUnavailableError when any relationship is unavailable
 */
export async function assertReferencesAvailable(
  tx: ReferenceDb,
  session: TenantSessionContext,
  refs: readonly TenantReference[],
): Promise<void> {
  await lockReferences(tx, session, refs)
}

/**
 * The vehicle type an explicit inspection template has to apply to.
 *
 * null means the vehicle carries no vehicle type. A value that is not a uuid
 * is refused: it is never read as "no vehicle type".
 */
function vehicleTypeContextOf(ref: TenantReference): string | null {
  const raw = (ref as unknown as Record<string, unknown>).vehicleTypeId
  if (raw === null || raw === undefined) return null
  const normalized = normalizeReferenceId(raw)
  if (!normalized) throw new ReferenceUnavailableError()
  return normalized
}

/**
 * The vehicle types an inspection template has to apply to.
 *
 * The type of the vehicle comes first. The other types are the types that
 * describe the same type of vehicle: the copy of a company and the row of the
 * system defaults are one type, so a template of the parent applies to the
 * vehicle of the copy. A value that is not a uuid is refused.
 */
function vehicleTypeContextsOf(ref: TenantReference): Array<string | null> {
  const contexts: Array<string | null> = [vehicleTypeContextOf(ref)]
  const raw = (ref as unknown as Record<string, unknown>).vehicleTypeIds
  if (Array.isArray(raw)) {
    for (const value of raw) {
      if (value === null || value === undefined) continue
      const normalized = normalizeReferenceId(value)
      if (!normalized) throw new ReferenceUnavailableError()
      if (!contexts.includes(normalized)) contexts.push(normalized)
    }
  }
  return contexts
}

/** The context a reference must match, or null for a simple kind. */
function contextKeyOf(ref: TenantReference): string | null {
  switch (ref.kind) {
    case 'kitchenStation':
      return contextOf(ref, 'branchId')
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
 * locked in a deterministic order so a referenced row cannot change owner,
 * branch or parent before the operation completes.
 *
 * The lock is as strong as the caller asked for: `share` by default and
 * `update` for the rows the operation writes itself.
 */
async function loadSimpleKinds(ctx: LoadContext): Promise<void> {
  const { tx, tenantId, scope, refs } = ctx

  // Spec 007, review round 3, findings CX-R3-04 and CB-R3-03: ONE order
  // for the locks of a request, the order of the documents themselves:
  //
  //   insuranceEstimate -> workOrder -> sale -> user -> customer -> vehicle ->
  //   costCenter -> serviceType -> item -> insuranceCompany ->
  //   insuranceAssessor -> estimateTemplate -> warehouse -> branch ->
  //   appointment
  //
  // The estimate is the document a work order comes from, and the work
  // order is the document the customer, the appointment and the item hang
  // on. Every writer of these rows follows this order, so two requests that
  // share a row meet on that row in the same order and never on the two
  // locks in the opposite order.
  //
  // The estimate is locked first: the conversion of an estimate locks it
  // at its first read, and the removal of a work order locks the estimates
  // that name it before the work order itself.
  //
  // WORKORDER-BOOKING-LOCK-INVERSION: the user rows come BEFORE the customer
  // rows. A booking takes the users of its actor and of its staff with
  // FOR NO KEY UPDATE and only then the customer with FOR SHARE
  // (src/lib/appointments/booking/transaction.ts, src/lib/appointments/booking/create.ts),
  // so a request that locked the customer first met the booking on the two
  // rows in the opposite order, and PostgreSQL answered one of the two with
  // 40P01. Every writer of both rows now takes the users first.
  //
  // THE GLOBAL ORDER OF THE ROW LOCKS OF THE APPLICATION
  // (docs/pospay/LOCK_ORDER.md, verified against the code):
  //
  //   pos_opening_entries (the row of the shift)
  //     -> the POS branch-bills advisory lock, one per branch, in the order of
  //        the branch ids (src/lib/pos/open-table-bills.ts:117)
  //     -> the branch delivery policy row, or the scoped parent branches row
  //        while no policy exists: FOR SHARE on acceptance, FOR UPDATE on
  //        configuration (src/lib/pos/delivery/locks.ts, slot 2b)
  //     -> applicable booking and deposit keys (3)
  //     -> kitchen routing keys (3a), ordered by branch id, before the order
  //        (shared for operations, exclusive for configuration, no upgrades)
  //     -> restaurant_orders / sales_orders
  //     -> work_orders
  //     -> sales
  //     -> users
  //     -> customers
  //     -> gift_cards
  //     -> the document-number counter advisory lock: nextCounterNumber
  //        (src/lib/db/document-number.ts:278) takes its lock in
  //        incrementCounter (src/lib/db/document-number.ts:226)
  //     -> items / warehouse_stock
  //     -> chart_of_accounts: the accounts of the ledger, FOR NO KEY UPDATE in
  //        acquireGLLocks and in createGLEntries (src/lib/accounting/gl.ts),
  //        after the fiscal_years rows those take FOR KEY SHARE, and then the
  //        writes themselves
  //
  // Every series of documents has a counter key of its own ('INV' and 'RTN'
  // for the invoices and the returns, 'WO' for the work orders), so two
  // requests that number different kinds of documents never meet on one
  // counter.
  //
  // The invoice comes BEFORE its customer: every writer of an invoice locks
  // the row of the sale and only then the row of its customer (PUT
  // /api/sales/[id], POST /api/sales/[id]/payments, POST /api/sales,
  // lockInvoiceExposure of src/lib/customers/credit-limit.ts). The users come
  // before the customers because a booking takes the users of its staff first.
  // The counter comes after the customers and the gift cards because an
  // invoice writer takes the number of the document after the customer it
  // names (src/__tests__/deadlock/f1-invoice-customer-order.pg.test.ts). The
  // shift row and the branch-bills lock come first because they decide the
  // whole set of rows a POS request may write.
  //
  // This function is the middle of that chain: it locks the estimate, the work
  // order, the sale, the users and the customers, and AFTER the customers the
  // vehicle, the cost center, the service type, the item, the insurance
  // company, the estimate template, the warehouse, the branch and the
  // appointment.
  const estimateIds = idsOf(refs, 'insuranceEstimate')
  if (estimateIds.length > 0) {
    const estimates = await lockEstimates(ctx, estimateIds, modeOf(refs, 'insuranceEstimate'))
    const warehouseBranch = await lockWarehouses(
      ctx,
      uniqueIds([...estimates.values()].map((estimate) => estimate.warehouseId)),
      'share',
    )
    for (const [id, estimate] of estimates) {
      if (!estimateInScope(scope, estimate, warehouseBranch)) continue
      offer(ctx, 'insuranceEstimate', id, null, estimate.row)
    }
  }

  const workOrderIds = idsOf(refs, 'workOrder')
  if (workOrderIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(workOrders))
      .from(workOrders)
      .where(
        allOf(
          eq(workOrders.tenantId, tenantId),
          inArray(workOrders.id, workOrderIds),
          branchFilter(scope, workOrders.branchId),
        ),
      )
      .orderBy(workOrders.id)
      .for(modeOf(refs, 'workOrder'))
    for (const row of rows) offer(ctx, 'workOrder', row.id, null, row)
  }

  // WO-CANCEL-TWO-CUSTOMERS, review round 1 (P1): the invoice comes BEFORE
  // the customer. Every writer of an invoice locks the row of the sale and
  // only then the row of the customer of that sale (PUT /api/sales/[id],
  // POST /api/sales/[id]/payments, POST /api/sales,
  // lockInvoiceExposure of src/lib/customers/credit-limit.ts), so a request
  // that locked the customers first met those writers on the two rows in the
  // opposite order and PostgreSQL answered one of them with 40P01. The
  // cancellation of an invoiced work order is the only caller that names a
  // 'sale' reference, and it now takes the same order as every invoice writer.
  const saleIds = idsOf(refs, 'sale')
  if (saleIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(sales))
      .from(sales)
      .where(allOf(eq(sales.tenantId, tenantId), inArray(sales.id, saleIds), branchFilter(scope, sales.branchId)))
      .orderBy(sales.id)
      .for(modeOf(refs, 'sale'))
    for (const row of rows) offer(ctx, 'sale', row.id, null, row)
  }

  const userIds = idsOf(refs, 'user')
  if (userIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(users))
      .from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, userIds)))
      .orderBy(users.id)
      .for(modeOf(refs, 'user'))
    for (const row of rows) offer(ctx, 'user', row.id, null, row)
  }

  const customerIds = idsOf(refs, 'customer')
  if (customerIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(customers))
      .from(customers)
      .where(and(eq(customers.tenantId, tenantId), inArray(customers.id, customerIds)))
      .orderBy(customers.id)
      .for(modeOf(refs, 'customer'))
    for (const row of rows) offer(ctx, 'customer', row.id, null, row)
  }

  const vehicleIds = idsOf(refs, 'vehicle')
  if (vehicleIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(vehicles))
      .from(vehicles)
      .where(and(eq(vehicles.tenantId, tenantId), inArray(vehicles.id, vehicleIds)))
      .orderBy(vehicles.id)
      .for(modeOf(refs, 'vehicle'))
    for (const row of rows) offer(ctx, 'vehicle', row.id, null, row)
  }

  const costCenterIds = idsOf(refs, 'costCenter')
  if (costCenterIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(costCenters))
      .from(costCenters)
      .where(and(eq(costCenters.tenantId, tenantId), inArray(costCenters.id, costCenterIds)))
      .orderBy(costCenters.id)
      .for(modeOf(refs, 'costCenter'))
    for (const row of rows) offer(ctx, 'costCenter', row.id, null, row)
  }

  const serviceTypeIds = idsOf(refs, 'serviceType')
  if (serviceTypeIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(serviceTypes))
      .from(serviceTypes)
      .where(and(eq(serviceTypes.tenantId, tenantId), inArray(serviceTypes.id, serviceTypeIds)))
      .orderBy(serviceTypes.id)
      .for(modeOf(refs, 'serviceType'))
    for (const row of rows) offer(ctx, 'serviceType', row.id, null, row)
  }

  const stationIds = idsOf(refs, 'kitchenStation')
  if (stationIds.length > 0) {
    const rows = await tx.select(getTableColumns(kitchenStations)).from(kitchenStations)
      .where(allOf(eq(kitchenStations.tenantId, tenantId), inArray(kitchenStations.id, stationIds),
        branchFilter(scope, kitchenStations.branchId)))
      .orderBy(kitchenStations.id)
      .for(modeOf(refs, 'kitchenStation'))
    for (const row of rows) offer(ctx, 'kitchenStation', row.id, row.branchId, row)
  }

  const categoryIds = idsOf(refs, 'category')
  if (categoryIds.length > 0) {
    const rows = await tx.select(getTableColumns(categories)).from(categories)
      .where(and(eq(categories.tenantId, tenantId), inArray(categories.id, categoryIds)))
      .orderBy(categories.id)
      .for(modeOf(refs, 'category'))
    for (const row of rows) offer(ctx, 'category', row.id, null, row)
  }

  const itemIds = idsOf(refs, 'item')
  if (itemIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(items))
      .from(items)
      .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
      .orderBy(items.id)
      .for(modeOf(refs, 'item'))
    for (const row of rows) offer(ctx, 'item', row.id, null, row)
  }

  const insuranceCompanyIds = idsOf(refs, 'insuranceCompany')
  if (insuranceCompanyIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(insuranceCompanies))
      .from(insuranceCompanies)
      .where(and(eq(insuranceCompanies.tenantId, tenantId), inArray(insuranceCompanies.id, insuranceCompanyIds)))
      .orderBy(insuranceCompanies.id)
      .for(modeOf(refs, 'insuranceCompany'))
    for (const row of rows) offer(ctx, 'insuranceCompany', row.id, null, row)
  }

  const assessorIds = idsOf(refs, 'insuranceAssessor')
  const assessorOfCompanyIds = idsOf(refs, 'insuranceAssessorOfCompany')
  const assessorMode = modeOf(refs, 'insuranceAssessor', 'insuranceAssessorOfCompany')
  if (assessorIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(insuranceAssessors))
      .from(insuranceAssessors)
      .where(and(eq(insuranceAssessors.tenantId, tenantId), inArray(insuranceAssessors.id, assessorIds)))
      .orderBy(insuranceAssessors.id)
      .for(assessorMode)
    for (const row of rows) offer(ctx, 'insuranceAssessor', row.id, null, row)
  }

  if (assessorOfCompanyIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(insuranceAssessors))
      .from(insuranceAssessors)
      .where(and(eq(insuranceAssessors.tenantId, tenantId), inArray(insuranceAssessors.id, assessorOfCompanyIds)))
      .orderBy(insuranceAssessors.id)
      .for(assessorMode)
    for (const row of rows) {
      if (row.insuranceCompanyId) {
        offer(ctx, 'insuranceAssessorOfCompany', row.id, row.insuranceCompanyId, row)
      }
    }
  }

  const templateIds = idsOf(refs, 'estimateTemplate')
  if (templateIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(estimateTemplates))
      .from(estimateTemplates)
      .where(and(eq(estimateTemplates.tenantId, tenantId), inArray(estimateTemplates.id, templateIds)))
      .orderBy(estimateTemplates.id)
      .for(modeOf(refs, 'estimateTemplate'))
    for (const row of rows) offer(ctx, 'estimateTemplate', row.id, null, row)
  }

  // A stock location is branch dependent: the stamp of the row answers the scope.
  const warehouseIds = idsOf(refs, 'warehouse')
  if (warehouseIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(warehouses))
      .from(warehouses)
      .where(
        allOf(
          eq(warehouses.tenantId, tenantId),
          inArray(warehouses.id, warehouseIds),
          branchFilter(scope, warehouses.branchId),
        ),
      )
      .orderBy(warehouses.id)
      .for(modeOf(refs, 'warehouse'))
    for (const row of rows) offer(ctx, 'warehouse', row.id, null, row)
  }

  const branchIds = idsOf(refs, 'branch')
  if (branchIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(branches))
      .from(branches)
      .where(allOf(eq(branches.tenantId, tenantId), inArray(branches.id, branchIds), branchFilter(scope, branches.id)))
      .orderBy(branches.id)
      .for(modeOf(refs, 'branch'))
    for (const row of rows) offer(ctx, 'branch', row.id, null, row)
  }


  const appointmentIds = idsOf(refs, 'appointment')
  if (appointmentIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(appointments))
      .from(appointments)
      .where(
        allOf(
          eq(appointments.tenantId, tenantId),
          inArray(appointments.id, appointmentIds),
          branchFilter(scope, appointments.branchId),
        ),
      )
      .orderBy(appointments.id)
      .for(modeOf(refs, 'appointment'))
    for (const row of rows) offer(ctx, 'appointment', row.id, null, row)
  }

}

/**
 * The estimates of these ids, locked in id order, with their stock location.
 *
 * A caller that writes the estimate asks for `'update'` on an
 * `insuranceEstimate` reference; an estimate that is only the parent of a
 * line, of an attachment or of a link source is locked for share.
 */
async function lockEstimates(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Map<string, { warehouseId: string | null; row: typeof insuranceEstimates.$inferSelect }>> {
  const found = new Map<string, { warehouseId: string | null; row: typeof insuranceEstimates.$inferSelect }>()
  if (ids.length === 0) return found

  const rows = await ctx.tx
    .select(getTableColumns(insuranceEstimates))
    .from(insuranceEstimates)
    .where(and(eq(insuranceEstimates.tenantId, ctx.tenantId), inArray(insuranceEstimates.id, [...ids])))
    .orderBy(insuranceEstimates.id)
    .for(mode)
  for (const row of rows) found.set(row.id, { warehouseId: row.warehouseId ?? null, row })
  return found
}

/** The stock locations of these ids, locked in id order, with their branch. */
async function lockWarehouses(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>()
  if (ids.length === 0) return found

  const rows = await ctx.tx
    .select({ id: warehouses.id, branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, ctx.tenantId), inArray(warehouses.id, [...ids])))
    .orderBy(warehouses.id)
    .for(mode)
  for (const row of rows) found.set(row.id, row.branchId ?? null)
  return found
}

/** The work orders of these ids, locked in id order, with their branch. */
async function lockWorkOrders(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>()
  if (ids.length === 0) return found

  const rows = await ctx.tx
    .select({ id: workOrders.id, branchId: workOrders.branchId })
    .from(workOrders)
    .where(and(eq(workOrders.tenantId, ctx.tenantId), inArray(workOrders.id, [...ids])))
    .orderBy(workOrders.id)
    .for(mode)
  for (const row of rows) found.set(row.id, row.branchId ?? null)
  return found
}

/**
 * The inspections of these ids, locked in id order, with their work order
 * and their row.
 *
 * The lock is the one of the request: the inspection is a child of the work
 * order, and the work order is locked before it (review round 3, CX-R3-03).
 */
async function lockInspectionRows(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Map<string, { workOrderId: string; row: typeof vehicleInspections.$inferSelect }>> {
  const found = new Map<string, { workOrderId: string; row: typeof vehicleInspections.$inferSelect }>()
  if (ids.length === 0) return found

  const rows = await ctx.tx
    .select(getTableColumns(vehicleInspections))
    .from(vehicleInspections)
    .where(and(eq(vehicleInspections.tenantId, ctx.tenantId), inArray(vehicleInspections.id, [...ids])))
    .orderBy(vehicleInspections.id)
    .for(mode)
  for (const row of rows) {
    if (row.workOrderId) found.set(row.id, { workOrderId: row.workOrderId, row })
  }
  return found
}

/**
 * The work orders of these inspections, read WITHOUT a lock.
 *
 * The ids are read first, so the work orders can be locked BEFORE the
 * inspections that name them: the removal of an inspection locks the work
 * order first and the inspection afterwards (review round 4, CX-R4-02).
 */
async function readInspectionWorkOrders(
  ctx: LoadContext,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  if (ids.length === 0) return found

  const rows = await ctx.tx
    .select({ id: vehicleInspections.id, workOrderId: vehicleInspections.workOrderId })
    .from(vehicleInspections)
    .where(and(eq(vehicleInspections.tenantId, ctx.tenantId), inArray(vehicleInspections.id, [...ids])))
    .orderBy(vehicleInspections.id)
  for (const row of rows) {
    if (row.workOrderId) found.set(row.id, row.workOrderId)
  }
  return found
}

/** The inspections of these ids, locked in id order, with their work order. */
async function lockInspections(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  if (ids.length === 0) return found

  const rows = await ctx.tx
    .select({ id: vehicleInspections.id, workOrderId: vehicleInspections.workOrderId })
    .from(vehicleInspections)
    .where(and(eq(vehicleInspections.tenantId, ctx.tenantId), inArray(vehicleInspections.id, [...ids])))
    .orderBy(vehicleInspections.id)
    .for(mode)
  for (const row of rows) {
    if (row.workOrderId) found.set(row.id, row.workOrderId)
  }
  return found
}

/** The sales of these ids, locked in id order. */
async function lockSales(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Set<string>> {
  const found = new Set<string>()
  if (ids.length === 0) return found

  const rows = await ctx.tx
    .select({ id: sales.id })
    .from(sales)
    .where(and(eq(sales.tenantId, ctx.tenantId), inArray(sales.id, [...ids])))
    .orderBy(sales.id)
    .for(mode)
  for (const row of rows) found.add(row.id)
  return found
}

/**
 * True when the estimate is inside the scope, from the locked rows.
 *
 * An estimate reaches its branch through its stock location: an estimate
 * without one belongs to no branch, and a stock location the caller may not
 * read answers no branch either. A company-wide caller keeps both.
 */
function estimateInScope(
  scope: BranchScope,
  estimate: { warehouseId: string | null } | undefined,
  warehouseBranch: Map<string, string | null>,
): boolean {
  if (!estimate) return false
  // An estimate without a stock location belongs to no branch (B1a): only a
  // company-wide person may act on it.
  if (!estimate.warehouseId) return inScope(scope, null)
  // Spec 007, review round 1 (R1-07): a stock location that is not one of
  // the tenant is not a stock location without a branch. The estimate that
  // names it is not available to this request: a company-wide person may
  // not pass with a reference to the stock location of another company.
  const branchId = warehouseBranch.get(estimate.warehouseId)
  if (branchId === undefined) return false
  return inScope(scope, branchId)
}

/**
 * The catalogues whose owner column is nullable: a row of the current tenant,
 * or a documented system row whose required ancestry is available.
 *
 * Every table is read twice. The rows of the current tenant are LOCKED, like
 * every other tenant row: they are editable by their own tenant, so they can
 * change owner, branch or parent between the check and the write. The shared
 * rows (`tenant_id IS NULL`) are read WITHOUT a lock: a locking read applies
 * the UPDATE policy of the table, and the policy of a shared row is
 * SELECT-only (migration 0123), so a lock would hide every system default from
 * the caller.
 *
 * The ancestry of a row is locked with it: a checklist item is reachable only
 * through a category of the expected template, and a template only through a
 * vehicle type the caller may use.
 */
async function loadCatalogueKinds(ctx: LoadContext): Promise<void> {
  const { refs } = ctx

  const vehicleTypeIds = idsOf(refs, 'vehicleType')
  if (vehicleTypeIds.length > 0) {
    const rows = await readVehicleTypes(ctx, vehicleTypeIds, modeOf(refs, 'vehicleType'))
    for (const row of rows) offer(ctx, 'vehicleType', row.id, null, row)
  }

  const inspectionTemplateIds = uniqueIds([
    ...idsOf(refs, 'inspectionTemplate'),
    ...idsOf(refs, 'inspectionTemplateForVehicle'),
  ])
  if (inspectionTemplateIds.length > 0) {
    const mode = modeOf(refs, 'inspectionTemplate', 'inspectionTemplateForVehicle')
    const rows = await readInspectionTemplates(ctx, inspectionTemplateIds, mode)

    // The ancestry of a template is its vehicle type: a template of a vehicle
    // type the caller may not use is not available.
    const usableTypes = await usableVehicleTypeIds(
      ctx,
      rows.map((row) => row.vehicleTypeId),
    )

    for (const row of rows) {
      if (row.vehicleTypeId && !usableTypes.has(row.vehicleTypeId)) continue
      // A template is available as itself, and as a template that applies to
      // the vehicle type it names (or to every vehicle when it names none).
      offer(ctx, 'inspectionTemplate', row.id, null, row)
      offer(ctx, 'inspectionTemplateForVehicle', row.id, row.vehicleTypeId ?? null, row)
    }
  }

  const diagramViewIds = idsOf(refs, 'diagramView')
  if (diagramViewIds.length > 0) {
    const rows = await readDiagramViews(ctx, diagramViewIds, modeOf(refs, 'diagramView'))

    // A diagram view is available only through the vehicle type it belongs to.
    const usableTypes = await usableVehicleTypeIds(
      ctx,
      rows.map((row) => row.vehicleTypeId),
    )

    for (const row of rows) {
      if (!usableTypes.has(row.vehicleTypeId)) continue
      offer(ctx, 'diagramView', row.id, row.vehicleTypeId, row)
    }
  }

  const checklistItemIds = idsOf(refs, 'checklistItem')
  if (checklistItemIds.length > 0) {
    // A checklist item is reachable only through a category of the expected
    // template, and that template only through a vehicle type the caller may
    // use: item -> category -> template -> vehicle type.
    const rows = await readChecklistItems(ctx, checklistItemIds, modeOf(refs, 'checklistItem'))
    const categories = await readCategories(ctx, uniqueIds(rows.map((row) => row.categoryId)), 'share')
    const templateOfCategory = new Map(categories.map((category) => [category.id, category.templateId]))

    const templates = await readInspectionTemplates(
      ctx,
      uniqueIds([...templateOfCategory.values()]),
      'share',
    )
    const usableTypes = await usableVehicleTypeIds(
      ctx,
      templates.map((template) => template.vehicleTypeId),
    )
    const usableTemplates = new Set(
      templates
        .filter((template) => !template.vehicleTypeId || usableTypes.has(template.vehicleTypeId))
        .map((template) => template.id),
    )

    for (const row of rows) {
      const templateId = templateOfCategory.get(row.categoryId)
      if (!templateId || !usableTemplates.has(templateId)) continue
      offer(ctx, 'checklistItem', row.id, templateId, row)
    }
  }
}

/** The vehicle types of these ids the caller may use, as ancestors. */
async function usableVehicleTypeIds(
  ctx: LoadContext,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<Set<string>> {
  const rows = await readVehicleTypes(ctx, uniqueIds(ids), 'share')
  return new Set(rows.map((row) => row.id))
}

/** The available vehicle types: the tenant's own rows and the system defaults. */
async function readVehicleTypes(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Array<typeof vehicleTypes.$inferSelect>> {
  if (ids.length === 0) return []
  const { tx, tenantId } = ctx

  const own = await tx
    .select(getTableColumns(vehicleTypes))
    .from(vehicleTypes)
    .where(and(eq(vehicleTypes.tenantId, tenantId), inArray(vehicleTypes.id, [...ids])))
    .orderBy(vehicleTypes.id)
    .for(mode)
  const shared = await tx
    .select(getTableColumns(vehicleTypes))
    .from(vehicleTypes)
    .where(
      and(
        inArray(vehicleTypes.id, [...ids]),
        isNull(vehicleTypes.tenantId),
        eq(vehicleTypes.isSystemDefault, true),
      ),
    )
    .orderBy(vehicleTypes.id)
  return [...own, ...shared]
}

/** The available inspection templates: the tenant's own rows and the shared rows. */
async function readInspectionTemplates(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Array<typeof inspectionTemplates.$inferSelect>> {
  if (ids.length === 0) return []
  const { tx, tenantId } = ctx

  const own = await tx
    .select(getTableColumns(inspectionTemplates))
    .from(inspectionTemplates)
    .where(and(eq(inspectionTemplates.tenantId, tenantId), inArray(inspectionTemplates.id, [...ids])))
    .orderBy(inspectionTemplates.id)
    .for(mode)
  const shared = await tx
    .select(getTableColumns(inspectionTemplates))
    .from(inspectionTemplates)
    .where(and(inArray(inspectionTemplates.id, [...ids]), isNull(inspectionTemplates.tenantId)))
    .orderBy(inspectionTemplates.id)
  return [...own, ...shared]
}

/** The available diagram views: the tenant's own rows and the shared rows. */
async function readDiagramViews(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Array<typeof vehicleTypeDiagramViews.$inferSelect>> {
  if (ids.length === 0) return []
  const { tx, tenantId } = ctx

  const own = await tx
    .select(getTableColumns(vehicleTypeDiagramViews))
    .from(vehicleTypeDiagramViews)
    .where(
      and(eq(vehicleTypeDiagramViews.tenantId, tenantId), inArray(vehicleTypeDiagramViews.id, [...ids])),
    )
    .orderBy(vehicleTypeDiagramViews.id)
    .for(mode)
  const shared = await tx
    .select(getTableColumns(vehicleTypeDiagramViews))
    .from(vehicleTypeDiagramViews)
    .where(and(inArray(vehicleTypeDiagramViews.id, [...ids]), isNull(vehicleTypeDiagramViews.tenantId)))
    .orderBy(vehicleTypeDiagramViews.id)
  return [...own, ...shared]
}

/** The available checklist items: the tenant's own rows and the shared rows. */
async function readChecklistItems(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Array<typeof inspectionChecklistItems.$inferSelect>> {
  if (ids.length === 0) return []
  const { tx, tenantId } = ctx

  const own = await tx
    .select(getTableColumns(inspectionChecklistItems))
    .from(inspectionChecklistItems)
    .where(
      and(eq(inspectionChecklistItems.tenantId, tenantId), inArray(inspectionChecklistItems.id, [...ids])),
    )
    .orderBy(inspectionChecklistItems.id)
    .for(mode)
  const shared = await tx
    .select(getTableColumns(inspectionChecklistItems))
    .from(inspectionChecklistItems)
    .where(and(inArray(inspectionChecklistItems.id, [...ids]), isNull(inspectionChecklistItems.tenantId)))
    .orderBy(inspectionChecklistItems.id)
  return [...own, ...shared]
}

/**
 * The available categories: the tenant's own rows and the shared rows.
 *
 * A category of another tenant is not available, so a checklist item can never
 * reach a template through a category the caller does not own.
 */
async function readCategories(
  ctx: LoadContext,
  ids: readonly string[],
  mode: ReferenceLockMode,
): Promise<Array<typeof inspectionCategories.$inferSelect>> {
  if (ids.length === 0) return []
  const { tx, tenantId } = ctx

  const own = await tx
    .select(getTableColumns(inspectionCategories))
    .from(inspectionCategories)
    .where(and(eq(inspectionCategories.tenantId, tenantId), inArray(inspectionCategories.id, [...ids])))
    .orderBy(inspectionCategories.id)
    .for(mode)
  const shared = await tx
    .select(getTableColumns(inspectionCategories))
    .from(inspectionCategories)
    .where(and(inArray(inspectionCategories.id, [...ids]), isNull(inspectionCategories.tenantId)))
    .orderBy(inspectionCategories.id)
  return [...own, ...shared]
}

/**
 * The kinds that must belong to an exact parent, and inherit its scope.
 *
 * The leaf is locked with the mode of its references; the parents that decide
 * its parentage and its scope are locked for share, each table in its own
 * statement and in id order, and the scope is answered from those locked rows.
 */
async function loadChildKinds(ctx: LoadContext): Promise<void> {
  const { tx, tenantId, scope, refs } = ctx

  // Spec 007, review round 3, finding CX-R3-03: the work order of the
  // tree is locked BEFORE the inspection and before the rows under it.
  // The removal of an inspection locks the work order first (the guard of
  // migration 0161), and the upload of a photo locked the inspection first
  // and the work order afterwards: the two requests met on the two locks in
  // the opposite order, and PostgreSQL answered one of them with 40P01.
  const parentOrderIds = uniqueIds(
    refs
      .filter(
        (ref) =>
          ref.kind === 'inspection' ||
          ref.kind === 'workOrderPart' ||
          ref.kind === 'workOrderService',
      )
      .map((ref) => contextOf(ref, 'workOrderId')),
  )
  const parentOrders = await lockWorkOrders(ctx, parentOrderIds, 'share')

  // The inspections are locked before the rows that hang on them.
  const inspectionIds = uniqueIds([
    ...idsOf(refs, 'inspection'),
    ...refs
      .filter(
        (ref) =>
          ref.kind === 'inspectionResponse' ||
          ref.kind === 'damageMark' ||
          ref.kind === 'inspectionPhoto',
      )
      .map((ref) => contextOf(ref, 'inspectionId')),
  ])
  const inspectionMode = modeOf(
    refs,
    'inspection',
    'inspectionResponse',
    'damageMark',
    'inspectionPhoto',
  )
  const inspectionRows = await lockInspectionRows(ctx, inspectionIds, inspectionMode)

  const partIds = idsOf(refs, 'workOrderPart')
  if (partIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(workOrderParts))
      .from(workOrderParts)
      .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(workOrderParts.tenantId, tenantId),
          inArray(workOrderParts.id, partIds),
          eq(workOrders.tenantId, tenantId),
        ),
      )
      .orderBy(workOrderParts.id)
      .for(modeOf(refs, 'workOrderPart'), { of: workOrderParts })

    const parents = parentOrders
    for (const row of rows) {
      const branchId = parents.get(row.workOrderId)
      if (branchId === undefined || !inScope(scope, branchId)) continue
      offer(ctx, 'workOrderPart', row.id, row.workOrderId, row)
    }
  }

  const serviceIds = idsOf(refs, 'workOrderService')
  if (serviceIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(workOrderServices))
      .from(workOrderServices)
      .innerJoin(workOrders, eq(workOrderServices.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(workOrderServices.tenantId, tenantId),
          inArray(workOrderServices.id, serviceIds),
          eq(workOrders.tenantId, tenantId),
        ),
      )
      .orderBy(workOrderServices.id)
      .for(modeOf(refs, 'workOrderService'), { of: workOrderServices })

    const parents = parentOrders
    for (const row of rows) {
      const branchId = parents.get(row.workOrderId)
      if (branchId === undefined || !inScope(scope, branchId)) continue
      offer(ctx, 'workOrderService', row.id, row.workOrderId, row)
    }
  }

  const inspectionRefIds = idsOf(refs, 'inspection')
  if (inspectionRefIds.length > 0) {
    for (const [id, entry] of inspectionRows) {
      const branchId = parentOrders.get(entry.workOrderId)
      if (branchId === undefined || !inScope(scope, branchId)) continue
      offer(ctx, 'inspection', id, entry.workOrderId, entry.row)
    }
  }

  const responseIds = idsOf(refs, 'inspectionResponse')
  if (responseIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(inspectionResponses))
      .from(inspectionResponses)
      .innerJoin(vehicleInspections, eq(inspectionResponses.inspectionId, vehicleInspections.id))
      .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(inspectionResponses.tenantId, tenantId),
          inArray(inspectionResponses.id, responseIds),
          eq(vehicleInspections.tenantId, tenantId),
          eq(workOrders.tenantId, tenantId),
        ),
      )
      .orderBy(inspectionResponses.id)
      .for(modeOf(refs, 'inspectionResponse'), { of: inspectionResponses })

    await offerInspectionChildren(ctx, rows, 'inspectionResponse', inspectionRows, parentOrders)
  }

  const markIds = idsOf(refs, 'damageMark')
  if (markIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(inspectionDamageMarks))
      .from(inspectionDamageMarks)
      .innerJoin(vehicleInspections, eq(inspectionDamageMarks.inspectionId, vehicleInspections.id))
      .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(inspectionDamageMarks.tenantId, tenantId),
          inArray(inspectionDamageMarks.id, markIds),
          eq(vehicleInspections.tenantId, tenantId),
          eq(workOrders.tenantId, tenantId),
        ),
      )
      .orderBy(inspectionDamageMarks.id)
      .for(modeOf(refs, 'damageMark'), { of: inspectionDamageMarks })

    await offerInspectionChildren(ctx, rows, 'damageMark', inspectionRows, parentOrders)
  }

  const photoIds = idsOf(refs, 'inspectionPhoto')
  if (photoIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(inspectionPhotos))
      .from(inspectionPhotos)
      .innerJoin(vehicleInspections, eq(inspectionPhotos.inspectionId, vehicleInspections.id))
      .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
      .where(
        allOf(
          eq(inspectionPhotos.tenantId, tenantId),
          inArray(inspectionPhotos.id, photoIds),
          eq(vehicleInspections.tenantId, tenantId),
          eq(workOrders.tenantId, tenantId),
        ),
      )
      .orderBy(inspectionPhotos.id)
      .for(modeOf(refs, 'inspectionPhoto'), { of: inspectionPhotos })

    await offerInspectionChildren(ctx, rows, 'inspectionPhoto', inspectionRows, parentOrders)
  }

  const estimateLineIds = idsOf(refs, 'estimateLine')
  if (estimateLineIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(insuranceEstimateItems))
      .from(insuranceEstimateItems)
      .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
      .where(
        allOf(
          eq(insuranceEstimateItems.tenantId, tenantId),
          inArray(insuranceEstimateItems.id, estimateLineIds),
          eq(insuranceEstimates.tenantId, tenantId),
        ),
      )
      .orderBy(insuranceEstimateItems.id)
      .for(modeOf(refs, 'estimateLine'), { of: insuranceEstimateItems })

    const estimates = await lockEstimates(ctx, uniqueIds(rows.map((row) => row.estimateId)), 'share')
    const warehouseBranch = await lockWarehouses(
      ctx,
      uniqueIds([...estimates.values()].map((estimate) => estimate.warehouseId)),
      'share',
    )
    for (const row of rows) {
      if (!estimateInScope(scope, estimates.get(row.estimateId), warehouseBranch)) continue
      offer(ctx, 'estimateLine', row.id, row.estimateId, row)
    }
  }

  const paymentIds = idsOf(refs, 'payment')
  if (paymentIds.length > 0) {
    const rows = await tx
      .select(getTableColumns(payments))
      .from(payments)
      .where(
        allOf(
          eq(payments.tenantId, tenantId),
          inArray(payments.id, paymentIds),
          branchFilter(scope, payments.branchId),
        ),
      )
      .orderBy(payments.id)
      .for(modeOf(refs, 'payment'))

    // The sale decides the parentage of the payment: it is locked with it.
    const parents = await lockSales(ctx, uniqueIds(rows.map((row) => row.saleId)), 'share')
    for (const row of rows) {
      if (!row.saleId || !parents.has(row.saleId)) continue
      offer(ctx, 'payment', row.id, row.saleId, row)
    }
  }
}

/**
 * Offers the children of an inspection whose inspection and work order are
 * both available, from the locked parents.
 */
async function offerInspectionChildren(
  ctx: LoadContext,
  rows: ReadonlyArray<{ id: string; inspectionId: string }>,
  kind: 'inspectionResponse' | 'damageMark' | 'inspectionPhoto',
  inspections: Map<string, { workOrderId: string; row: unknown }>,
  parents: Map<string, string | null>,
): Promise<void> {
  for (const row of rows) {
    const inspection = inspections.get(row.inspectionId)
    if (!inspection) continue
    const branchId = parents.get(inspection.workOrderId)
    if (branchId === undefined || !inScope(ctx.scope, branchId)) continue
    offer(ctx, kind, row.id, row.inspectionId, row)
  }
}

/**
 * The attachment kinds: an estimate attachment is a row of the unified files
 * table that is attached to the estimate, and a link source is a row whose
 * own source scope may not widen the scope of the caller.
 *
 * The file is locked with the mode of its references; the document it is
 * attached to, and the stock location an estimate reaches its branch through,
 * are locked for share and answer the scope.
 */
async function loadAttachmentKinds(ctx: LoadContext): Promise<void> {
  const { tx, tenantId, scope, refs } = ctx

  const attachmentIds = idsOf(refs, 'estimateAttachment')
  if (attachmentIds.length > 0) {
    // Spec 007, review round 3, finding CX-R3-02: the estimate of the
    // attachment is locked BEFORE the row of the file. The upload of an
    // attachment locks the estimate first and the row of the file
    // afterwards, and the removal of an attachment locked the row of the
    // file first and the estimate afterwards: the two requests met on the
    // two locks in the opposite order, and PostgreSQL answered one of them
    // with 40P01.
    const estimates = await lockEstimates(
      ctx,
      uniqueIds(
        refs
          .filter((ref) => ref.kind === 'estimateAttachment')
          .map((ref) => contextOf(ref, 'estimateId')),
      ),
      'share',
    )
    const warehouseBranch = await lockWarehouses(
      ctx,
      uniqueIds([...estimates.values()].map((estimate) => estimate.warehouseId)),
      'share',
    )

    const rows = await tx
      .select(getTableColumns(files))
      .from(files)
      .innerJoin(insuranceEstimates, eq(files.attachedToId, insuranceEstimates.id))
      .where(
        allOf(
          eq(files.tenantId, tenantId),
          eq(files.attachedToType, 'estimate'),
          inArray(files.id, attachmentIds),
          eq(insuranceEstimates.tenantId, tenantId),
        ),
      )
      .orderBy(files.id)
      .for(modeOf(refs, 'estimateAttachment'), { of: files })

    for (const row of rows) {
      if (!row.attachedToId) continue
      if (!estimateInScope(scope, estimates.get(row.attachedToId), warehouseBranch)) continue
      offer(ctx, 'estimateAttachment', row.id, row.attachedToId, row)
    }
  }

  const sourceIds = idsOf(refs, 'attachmentSource')
  if (sourceIds.length > 0) {
    // Spec 007, review round 3, finding CX-R3-02: the parent document of
    // the source is locked BEFORE the row of the file, so the row of the
    // file is never locked before the estimate that decides its scope.
    // The rows are read once without a lock, to learn their parent.
    const preview = await tx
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

    // The parents of the rows whose branch is not answered by the row itself
    // are resolved in one query per document type.
    const parentBranch = await loadParentBranches(ctx, rowsNeedingParent(preview))

    const rows = await tx
      .select(getTableColumns(files))
      .from(files)
      .where(and(eq(files.tenantId, tenantId), inArray(files.id, sourceIds)))
      .orderBy(files.id)
      .for(modeOf(refs, 'attachmentSource'))

    // A row whose parent changed between the two reads is resolved now. The
    // row is locked already, so its parent is locked after it; the parent
    // of a row of the files table is not moved in practice.
    const missingParents = rowsNeedingParent(rows).filter(
      (row) => !parentBranch.has(`${row.attachedToType}:${row.attachedToId}`),
    )
    if (missingParents.length > 0) {
      for (const [key, branchId] of await loadParentBranches(ctx, missingParents)) {
        parentBranch.set(key, branchId)
      }
    }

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
        if (normalizeReferenceId(ref.id) !== row.id) continue
        const target = contextOf(ref, 'targetEstimateId')
        if (target) offer(ctx, 'attachmentSource', row.id, target, row)
      }
    }
  }
}

/**
 * The rows whose branch is not answered by the row itself.
 *
 * The row carries the stamp of its upload, and the rows written before the
 * stamp was introduced carry the branch of their parent document.
 */
function rowsNeedingParent(
  rows: ReadonlyArray<{
    attachedToType: string | null
    attachedToId: string | null
    branchId?: string | null
    linkedFromFileId?: string | null
    linkSourceBranchId?: string | null
  }>,
): Array<{ attachedToType: string | null; attachedToId: string | null }> {
  return rows.filter((row) => {
    const type = row.attachedToType ?? null
    if (!type || !(BRANCH_PARENTED_ATTACHMENT_TYPES as readonly string[]).includes(type)) return false
    if (row.linkSourceBranchId) return false
    const stampIsAuthoritative =
      typeof row.branchId === 'string' &&
      row.branchId.length > 0 &&
      (!(PARENT_RESOLVED_ATTACHMENT_TYPES as readonly string[]).includes(type) || Boolean(row.linkedFromFileId))
    return !stampIsAuthoritative && Boolean(row.attachedToId)
  })
}

/**
 * The branch of the parent documents of the attachment rows that need one.
 *
 * Every parent is locked for share, in id order, and filtered by its own
 * tenant: a parent that decides the scope of a link source may not change
 * branch, and may not be read through RLS alone.
 */
async function loadParentBranches(
  ctx: LoadContext,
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
      const found = await lockWorkOrders(ctx, list, 'share')
      for (const [id, branchId] of found) branches.set(`work_order:${id}`, branchId)
    } else if (type === 'purchase') {
      const found = await ctx.tx
        .select({ id: purchases.id, branchId: purchases.branchId })
        .from(purchases)
        .where(and(eq(purchases.tenantId, ctx.tenantId), inArray(purchases.id, list)))
        .orderBy(purchases.id)
        .for('share')
      for (const row of found) branches.set(`purchase:${row.id}`, row.branchId ?? null)
    } else if (type === 'purchase-order') {
      const found = await ctx.tx
        .select({ id: purchaseOrders.id, branchId: purchaseOrders.branchId })
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.tenantId, ctx.tenantId), inArray(purchaseOrders.id, list)))
        .orderBy(purchaseOrders.id)
        .for('share')
      for (const row of found) branches.set(`purchase-order:${row.id}`, row.branchId ?? null)
    } else if (type === 'inspection') {
      // Spec 007, review round 4 (CX-R4-02): the work order is locked BEFORE
      // the inspection. The removal of an inspection locks the work order
      // first and the inspection afterwards, so the two requests that met on
      // these two rows took them in the opposite order, and PostgreSQL
      // answered one of them with 40P01.
      //
      // The work orders are read WITHOUT a lock first, so they can be locked
      // before the inspections that name them.
      const workOrderIds = await readInspectionWorkOrders(ctx, list)
      const orders = await lockWorkOrders(ctx, uniqueIds([...workOrderIds.values()]), 'share')
      const inspections = await lockInspections(ctx, list, 'share')
      // The relation is verified after the locks: an inspection that names a
      // work order that was not locked answers no parent at all, and the
      // source is unavailable.
      for (const [id, workOrderId] of inspections) {
        const branchId = orders.get(workOrderId)
        if (branchId === undefined) continue
        branches.set(`inspection:${id}`, branchId)
      }
    } else if (type === 'estimate') {
      // An estimate reaches its branch through its stock location, and a
      // stock location that is not the caller's own answers no parent at all.
      const estimates = await lockEstimates(ctx, list, 'share')
      const warehouseBranch = await lockWarehouses(
        ctx,
        uniqueIds([...estimates.values()].map((estimate) => estimate.warehouseId)),
        'share',
      )
      for (const [id, estimate] of estimates) {
        // Spec 007, review round 2 (CX-R2-05): an estimate without a stock
        // location belongs to no branch: it is company-only, and a
        // company-wide person may link a file to it.
        if (!estimate.warehouseId) {
          branches.set(`estimate:${id}`, null)
          continue
        }
        // A stock location that is not one of the tenant answers no parent
        // at all: the source is unavailable.
        const branchId = warehouseBranch.get(estimate.warehouseId)
        if (branchId === undefined) continue
        branches.set(`estimate:${id}`, branchId)
      }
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
