import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { workOrders, workOrderServices, workOrderParts, items, vehicles, customers, warehouseStock, warehouses, sales } from '@/lib/db/schema'
import { eq, desc, and, sql, or, ilike, inArray, isNull, type SQL } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { requirePermission } from '@/lib/auth/roles'
import { generateActivityDescription } from '@/lib/utils/activity-log'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import type { TenantDb } from '@/lib/db/tenant-context'
import { nextCounterNumber } from '@/lib/db/document-number'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { workOrdersListSchema, createWorkOrderSchema } from '@/lib/validation/schemas/work-orders'
import { branchOfWarehouse, branchOfDefault } from '@/lib/branches/writers'
import { workOrderInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { workOrderTotalsForWrite } from '@/lib/work-orders/server-totals'
import { workOrderPartTotal, workOrderServiceTotal } from '@/lib/work-orders/screen-totals'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  ReferenceUnavailableError,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { loadSaleStockReservations, WORK_ORDER_RESERVING_STATUSES } from '@/lib/sales/stock-reservations'
import { lockItems } from '@/lib/uom/purchase'
import { prelockInventory } from '@/lib/uom/locks'
import { type UomQueryable } from '@/lib/uom/resolve'
import { checkAvailability } from '@/lib/uom/availability'
import { formatBaseQuantity, parseAggregateBaseQuantityMills, parseBaseQuantityText } from '@/lib/uom/quantity'
import { isUomError, uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/http'

/**
 * The stock locations whose stock the work-order oracle may read.
 *
 * Station 1.9b, B5: the stock is summed over the warehouses of the branches
 * of the person. A company-wide person reads every warehouse, and a scoped
 * person reads only the warehouses of the branches of that person, so a
 * warehouse of a hidden branch is never read and its stock and commitments
 * never reach the answer.
 */
async function loadVisibleWarehouseIds(
  db: TenantDb,
  tenantId: string,
  scope: BranchScope,
): Promise<string[]> {
  const rows = await db
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(
      and(
        eq(warehouses.tenantId, tenantId),
        warehouseBranchFilter(scope, warehouses.branchId)
      )
    )
    .orderBy(warehouses.id)

  const unique = new Set<string>()
  for (const row of rows) unique.add(row.id.toLowerCase())
  return [...unique].sort()
}

/**
 * The available stock per item of the authorized stock locations, in exact
 * base mills.
 *
 * Station 1.9b, B5: the physical stock and the persistent reservation
 * (reserved_stock) of the visible warehouses are summed per item. The shared
 * reservation reader of every visible location is the source of the dynamic
 * commitments: the parts of the draft work orders, the active holds and the
 * stock-holding estimates of that location. Every commitment belongs to one
 * location, so each visible reservation is counted once (FR-044, T071).
 * The active work orders that carry no stock location are added once: they
 * belong to no location, so they are read once for the branches the person
 * may see instead of per warehouse.
 */
async function loadAvailableStockMills(
  db: TenantDb,
  tenantId: string,
  warehouseIds: string[],
  itemIds: string[],
  scope: BranchScope,
): Promise<Map<string, bigint>> {
  const available = new Map<string, bigint>()
  if (itemIds.length === 0) return available

  const currentByItem = new Map<string, bigint>()
  const reservedByItem = new Map<string, bigint>()
  if (warehouseIds.length > 0) {
    const stockRows = await db
      .select({
        itemId: warehouseStock.itemId,
        currentStock: warehouseStock.currentStock,
        reservedStock: warehouseStock.reservedStock,
      })
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.tenantId, tenantId),
          inArray(warehouseStock.warehouseId, warehouseIds),
          inArray(warehouseStock.itemId, itemIds)
        )
      )

    for (const row of stockRows) {
      const key = row.itemId.toLowerCase()
      const currentMills = parseBaseQuantityText(row.currentStock).mills
      const reservedMills = parseBaseQuantityText(row.reservedStock, { allowNegative: false }).mills
      // Aggregates are readings over rows, so they accumulate without the
      // single-row storage cap.
      currentByItem.set(key, (currentByItem.get(key) ?? BigInt(0)) + currentMills)
      reservedByItem.set(key, (reservedByItem.get(key) ?? BigInt(0)) + reservedMills)
    }
  }

  const dynamicByItem = new Map<string, bigint>()
  for (const warehouseId of warehouseIds) {
    const reservations = await loadSaleStockReservations(db, { tenantId, warehouseId })
    for (const [itemId, mills] of reservations.snapshotMills) {
      const key = itemId.toLowerCase()
      dynamicByItem.set(key, (dynamicByItem.get(key) ?? BigInt(0)) + mills)
    }
  }

  // The active work orders that carry no stock location commit stock of no
  // warehouse, so they are added once over the whole scope — even when no
  // warehouse is visible — for the branches the person may see.
  const warehouseLessWorkOrders = await db
    .select({
      itemId: workOrderParts.itemId,
      reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
    })
    .from(workOrderParts)
    .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, tenantId)))
    .where(and(
      eq(workOrderParts.tenantId, tenantId),
      eq(workOrders.tenantId, tenantId),
      inArray(workOrderParts.itemId, itemIds),
      isNull(workOrders.warehouseId),
      inArray(workOrders.status, [...WORK_ORDER_RESERVING_STATUSES]),
      branchFilter(scope, workOrders.branchId),
    ))
    .groupBy(workOrderParts.itemId)
  for (const row of warehouseLessWorkOrders) {
    if (!row.itemId) continue
    const key = row.itemId.toLowerCase()
    const mills = parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false })
    dynamicByItem.set(key, (dynamicByItem.get(key) ?? BigInt(0)) + mills)
  }

  for (const itemId of itemIds) {
    const key = itemId.toLowerCase()
    const currentMills = currentByItem.get(key) ?? BigInt(0)
    const reservedMills = reservedByItem.get(key) ?? BigInt(0)
    const dynamicMills = dynamicByItem.get(key) ?? BigInt(0)
    available.set(key, currentMills - reservedMills - dynamicMills)
  }
  return available
}

/** The aggregated demand of the submitted parts in exact base mills (repeated items are summed). */
function partDemandMills(parts: Array<{ itemId: string; quantity: number }>): Map<string, bigint> {
  const demand = new Map<string, bigint>()
  for (const part of parts) {
    const key = part.itemId.toLowerCase()
    const quantityMills = parseBaseQuantityText(String(part.quantity), { allowNegative: false }).mills
    demand.set(key, (demand.get(key) ?? BigInt(0)) + quantityMills)
  }
  return demand
}

/** Refuses a shortage through the shared availability contract with the exact amounts. */
function assertDemandCovered(
  demandByItem: ReadonlyMap<string, bigint>,
  availableByItem: ReadonlyMap<string, bigint>,
  itemRows: ReadonlyMap<string, { name: string; trackStock: boolean }>,
): void {
  for (const itemId of [...demandByItem.keys()].sort()) {
    const item = itemRows.get(itemId)
    if (!item?.trackStock) continue
    const demandMills = demandByItem.get(itemId) ?? BigInt(0)
    const availableMills = availableByItem.get(itemId) ?? BigInt(0)
    try {
      checkAvailability(availableMills, demandMills)
    } catch (error) {
      if (isUomError(error) && error.code === 'INSUFFICIENT_STOCK') {
        const available = availableMills > BigInt(0) ? availableMills : BigInt(0)
        throw uomError(
          'INSUFFICIENT_STOCK',
          `Insufficient stock for "${item.name}". Available: ${formatBaseQuantity(available)}, Requested: ${formatBaseQuantity(demandMills)}`,
        )
      }
      throw error
    }
  }
}

// GET all work orders for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Issue #96: Require permission to view work orders
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    const parsed = validateSearchParams(request, workOrdersListSchema)
    if (!parsed.success) return parsed.response
    const { status, search, customerId, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const conditions: (SQL | undefined)[] = [eq(workOrders.tenantId, session.user.tenantId)]
      if (customerId) {
        conditions.push(eq(workOrders.customerId, customerId))
      }
      if (status) {
        conditions.push(eq(workOrders.status, status))
      }
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(workOrders.orderNo, `%${escaped}%`),
            ilike(workOrders.customerName, `%${escaped}%`),
            ilike(workOrders.vehiclePlate, `%${escaped}%`)
          )
        )
      }
      // Station 1.9, K9: the work orders of the branches outside the scope of
      // the person are not read. A company-wide person sees every work order.
      const scoped = branchFilter(scopeOf(session), workOrders.branchId)
      if (scoped) conditions.push(scoped)

      const whereClause = and(...conditions)

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(workOrders)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100) // Max 100 per page
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db.query.workOrders.findMany({
        where: whereClause,
        with: {
          customer: true,
          vehicle: {
            with: {
              vehicleType: true,
            },
          },
          assignedUser: { columns: { id: true, fullName: true, email: true, role: true } },
          services: {
            with: {
              serviceType: true,
            },
          },
          parts: {
            with: {
              item: true,
            },
          },
        },
        orderBy: [desc(workOrders.createdAt)],
        limit,
        offset,
      })

      // Fetch payment status for invoiced work orders
      const invoicedIds = result
        .filter(wo => wo.status === 'invoiced')
        .map(wo => wo.id)

      const salePaymentMap = new Map<string, { invoiceNo: string; saleTotal: string; paidAmount: string; saleStatus: string }>()

      if (invoicedIds.length > 0) {
        const saleRows = await db
          .select({
            workOrderId: sales.workOrderId,
            invoiceNo: sales.invoiceNo,
            total: sales.total,
            paidAmount: sales.paidAmount,
            status: sales.status,
          })
          .from(sales)
          .where(and(inArray(sales.workOrderId, invoicedIds), eq(sales.tenantId, session.user.tenantId)))

        for (const row of saleRows) {
          if (row.workOrderId) {
            salePaymentMap.set(row.workOrderId, {
              invoiceNo: row.invoiceNo,
              saleTotal: row.total,
              paidAmount: row.paidAmount,
              saleStatus: row.status,
            })
          }
        }
      }

      // Attach payment status to work orders
      const enriched = result.map(wo => {
        const saleInfo = salePaymentMap.get(wo.id)
        if (!saleInfo) return { ...wo, paymentStatus: null, invoiceNo: null }

        const total = parseFloat(saleInfo.saleTotal)
        const paid = parseFloat(saleInfo.paidAmount)
        let paymentStatus: string
        if (saleInfo.saleStatus === 'void') {
          paymentStatus = 'void'
        } else if (paid >= total) {
          paymentStatus = 'paid'
        } else if (paid > 0) {
          paymentStatus = 'partial'
        } else {
          paymentStatus = 'unpaid'
        }

        return { ...wo, paymentStatus, invoiceNo: saleInfo.invoiceNo }
      })

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(enriched)
      }

      return NextResponse.json({
        data: enriched,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders', error)
    return NextResponse.json({ error: 'Failed to fetch work orders' }, { status: 500 })
  }
}

// POST create new work order
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const parsed = await validateBody(request, createWorkOrderSchema)
    if (!parsed.success) return parsed.response
    const { customerId, vehicleId, priority, odometerIn, customerComplaint, assignedTo, warehouseId, costCenterId, services, parts, confirmCustomerMismatch } = parsed.data

    // Execute with RLS tenant context
    return await withTenantTransaction(session, async (db, client) => {
      // Spec 007 (WSR-012): every client-supplied relationship of this
      // operation is checked against the authenticated tenant and the
      // effective scope before any read of business data, any stock query,
      // any counter and any insert. A refusal throws through the transaction
      // boundary, so nothing of the operation is written.
      const supplied: TenantReference[] = []
      if (customerId) supplied.push({ kind: 'customer', id: customerId })
      if (vehicleId) supplied.push({ kind: 'vehicle', id: vehicleId })
      if (warehouseId) supplied.push({ kind: 'warehouse', id: warehouseId })
      if (assignedTo) supplied.push({ kind: 'user', id: assignedTo })
      if (costCenterId) supplied.push({ kind: 'costCenter', id: costCenterId })
      for (const service of services) {
        if (service.serviceTypeId) supplied.push({ kind: 'serviceType', id: service.serviceTypeId })
      }
      await assertReferencesAvailable(db, session, supplied)

      // The inventory items are validated before the stock is read, without
      // a row lock: the inventory prelock of plan §6.3 takes the complete set
      // FOR UPDATE after the document counter. A FOR SHARE here followed by
      // that FOR UPDATE would deadlock two writers that share an item.
      const partItemIds = [...new Set(parts.map((part) => part.itemId.toLowerCase()))].sort()
      const itemRowsById = new Map<string, typeof items.$inferSelect>()
      if (partItemIds.length > 0) {
        const itemRows = await db
          .select()
          .from(items)
          .where(and(eq(items.tenantId, session.user.tenantId), inArray(items.id, partItemIds)))
          .orderBy(items.id)
        for (const row of itemRows) itemRowsById.set(row.id.toLowerCase(), row)
        if (itemRowsById.size !== partItemIds.length) throw new ReferenceUnavailableError()
      }

      // Validate customerId belongs to tenant (RLS scopes the query)
      let customerSnapshot: string | null = null
      if (customerId) {
        const customer = await db.query.customers.findFirst({
          where: and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)),
        })
        if (!customer) {
          return NextResponse.json({ error: 'Invalid customer' }, { status: 400 })
        }
        customerSnapshot = customer.name
      }

      // Validate vehicleId and check customer ownership (RLS scopes the query)
      let vehiclePlateSnapshot: string | null = null
      let vehicleDescSnapshot: string | null = null
      if (vehicleId) {
        const vehicle = await db.query.vehicles.findFirst({
          where: and(eq(vehicles.id, vehicleId), eq(vehicles.tenantId, session.user.tenantId)),
        })
        if (!vehicle) {
          return NextResponse.json({ error: 'Invalid vehicle' }, { status: 400 })
        }
        vehiclePlateSnapshot = vehicle.licensePlate || null
        vehicleDescSnapshot = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ')

        // Check if vehicle belongs to the specified customer
        if (customerId && vehicle.customerId && vehicle.customerId !== customerId && !confirmCustomerMismatch) {
          // Spec 007: the stored owner of the vehicle is a relationship this
          // operation consumes, and the mismatch answer names it. It is
          // therefore checked before it is used, so the answer can never
          // disclose a record of another tenant or of another branch.
          await assertReferencesAvailable(db, session, [{ kind: 'customer', id: vehicle.customerId }])

          // Get vehicle owner's name for the warning
          const vehicleOwner = await db.query.customers.findFirst({
            where: and(eq(customers.id, vehicle.customerId), eq(customers.tenantId, session.user.tenantId)),
          })
          return NextResponse.json({
            error: 'CUSTOMER_VEHICLE_MISMATCH',
            message: `This vehicle belongs to "${vehicleOwner?.name || 'another customer'}". Do you want to proceed?`,
            vehicleOwnerName: vehicleOwner?.name || 'another customer',
            vehicleOwnerId: vehicle.customerId,
          }, { status: 409 })
        }
      }

      // Station 1.8: the branch of this work order is the branch of its own
      // stock location, and the default branch of the company when it has
      // none. The resolver locks the stock location FOR SHARE, so it cannot
      // move between this decision and the insert below.
      //
      // Station 1.9b, B15: the branch is resolved and refused here, before any
      // read of the stock and before the counter is written, so a person
      // outside the branch reads no stock of another branch and consumes no
      // order number.
      let workOrderBranchId: string | null = null
      try {
        if (warehouseId) {
          workOrderBranchId = await branchOfWarehouse(
            db,
            session.user.tenantId,
            warehouseId
          )
        } else {
          workOrderBranchId = await branchOfDefault(
            db,
            session.user.tenantId
          )
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return conflict
        throw error
      }

      // Station 1.9, K6: the work order lands in this branch, so the branch
      // has to be inside the scope of the person.
      const scope = scopeOf(session)
      requireBranchAccess(scope, workOrderBranchId)

      // The stock availability of every part is checked before the counter
      // and before any write. The oracle of a work order is the stock of the
      // stock locations visible to the person, as the branch-visible contract
      // always read it: every warehouse of the branches of the branch scope.
      // The supplied stock location stays authorized above as a reference of
      // the operation. The shared reservation reader of each visible location
      // counts the parts of the draft work orders, the active holds and the
      // stock-holding estimates of that location, and the repeated demand of
      // one item is aggregated (FR-044, T071).
      const demandMillsByItem = partDemandMills(parts)
      const demandItemIds = [...demandMillsByItem.keys()].sort()
      const visibleWarehouseIds = demandItemIds.length > 0
        ? await loadVisibleWarehouseIds(db, session.user.tenantId, scope)
        : []
      if (demandItemIds.length > 0) {
        const availableByItem = await loadAvailableStockMills(db, session.user.tenantId, visibleWarehouseIds, demandItemIds, scope)
        assertDemandCovered(demandMillsByItem, availableByItem, itemRowsById)
      }

      // Calculate totals from services and parts
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the rates are checked against it: a third decimal
      // is refused for a two-decimal currency and accepted for a three-decimal one.
      for (const service of services) {
        const parsed = parseMoneyInput(toAmountText(service.rate), currency)
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `Rate is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          )
        }
      }

      // The prices of the parts are money as well, so they are checked against the same
      // currency: a submitted price that carries more decimals than the currency has is
      // refused instead of being silently rounded (FR-017).
      for (const part of parts) {
        const parsedPrice = parseMoneyInput(toAmountText(part.unitPrice), currency)
        if (!parsedPrice.ok) {
          return NextResponse.json(
            { error: `Unit price is not valid for ${currency}: ${parsedPrice.reason}` },
            { status: 400 },
          )
        }

        const parsedDiscount = parseMoneyInput(toAmountText(part.discount || '0'), currency)
        if (!parsedDiscount.ok) {
          return NextResponse.json(
            { error: `Discount is not valid for ${currency}: ${parsedDiscount.reason}` },
            { status: 400 },
          )
        }
      }

      const totals = await workOrderTotalsForWrite(db, session.user.tenantId, currency, services, parts)

      // withTenantTransaction already runs in one transaction: the order number lock and all inserts share it, no nested transaction
      const orderNo = await nextCounterNumber(db, session.user.tenantId, 'WO')

      // Pre-lock the complete inventory set in the documented order (plan
      // §6.3): after the document counter, the items (11a), the vocabulary
      // and the mappings (11b) and the warehouse stock rows of every visible
      // stock location (11c), before the first insert. The visible location
      // set is read again here and the shared prelock deduplicates and sorts
      // the stock pairs, so the complete set is locked once. The commitments
      // are rechecked under these locks.
      if (demandItemIds.length > 0) {
        const lockedWarehouseIds = await loadVisibleWarehouseIds(db, session.user.tenantId, scope)
        // The catalogue of the rows comes from the prelock itself: lockItems
        // locks the items (11a) FOR UPDATE and returns their full rows, so a
        // separate FOR UPDATE read of the same rows in front of it would only
        // lock them a second time.
        const lockedCatalogue = await lockItems(db, client as unknown as UomQueryable, session.user.tenantId, demandItemIds)
        for (const [itemId, row] of lockedCatalogue) itemRowsById.set(itemId.toLowerCase(), row)
        if (lockedWarehouseIds.length > 0) {
          await prelockInventory(client as unknown as UomQueryable, {
            tenantId: session.user.tenantId,
            itemIds: [],
            stockPairs: demandItemIds.flatMap((itemId) =>
              lockedWarehouseIds.map((warehouseId) => ({ itemId, warehouseId }))
            ),
          })
        }
        const lockedAvailable = await loadAvailableStockMills(db, session.user.tenantId, lockedWarehouseIds, demandItemIds, scope)
        assertDemandCovered(demandMillsByItem, lockedAvailable, itemRowsById)
      }

      const [result] = await db.insert(workOrders).values(workOrderInsert({
        tenantId: session.user.tenantId,
        orderNo,
        customerId: customerId || null,
        vehicleId: vehicleId || null,
        warehouseId: warehouseId || null,
        // Station 1.8: the branch of the stock location of this work order.
        branchId: workOrderBranchId,
        customerName: customerSnapshot,
        vehiclePlate: vehiclePlateSnapshot,
        vehicleDescription: vehicleDescSnapshot,
        status: 'draft',
        priority: priority || 'normal',
        odometerIn,
        customerComplaint: customerComplaint || null,
        assignedTo: assignedTo || null,
        costCenterId: costCenterId || null,
        createdBy: userId,
        ...totals,
      })).returning()

      // Insert services if provided
      if (services.length > 0) {
        await db.insert(workOrderServices).values(
          services.map((s) => ({
            tenantId: session.user.tenantId,
            workOrderId: result.id,
            serviceTypeId: s.serviceTypeId || null,
            description: s.description || null,
            hours: String(s.hours),
            rate: toDbAmount(s.rate, currency, { integerDigits: 11 }),
            amount: toDbAmount(workOrderServiceTotal(s, currency), currency, { integerDigits: 11 }),
          }))
        )
      }

      // Insert parts if provided
      if (parts.length > 0) {
        await db.insert(workOrderParts).values(
          parts.map((p) => ({
            tenantId: session.user.tenantId,
            workOrderId: result.id,
            itemId: p.itemId,
            quantity: String(p.quantity),
            unitPrice: toDbAmount(p.unitPrice, currency, { integerDigits: 11 }),
            discount: toDbAmount(p.discount || '0', currency, { integerDigits: 11 }),
            total: toDbAmount(workOrderPartTotal(p, currency), currency, { integerDigits: 11 }),
          }))
        )
      }

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'work-order', 'created', result.id, {
        userId,
        entityName: result.orderNo,
        description: generateActivityDescription('create', 'work order', result.orderNo),
        branchIds: [result.branchId],
      })

      return NextResponse.json(result)
    })
  } catch (error: unknown) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other handler so it can never
    // be answered as a hierarchy conflict or as a server fault.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    // Station 6.1 (T071): an insufficient stock refusal keeps its stable 400
    // refusal contract, never a 500.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    logError('api/work-orders', error)

    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to create work order' }, { status: 500 })
  }
}
