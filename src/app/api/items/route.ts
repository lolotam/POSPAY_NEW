import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { availableSerialStock } from '@/lib/inventory/available-serial-stock'
import { items, workOrderParts, workOrders, heldSales, insuranceEstimates, insuranceEstimateItems, warehouseStock, warehouses, stockMovements, suppliers } from '@/lib/db/schema'
import { eq, and, sql, or, ilike, inArray, lte, isNotNull } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation'
import { itemsListSchema, createItemSchema } from '@/lib/validation/schemas/items'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import { resolveItemKind, isItemKindCheckViolation } from '@/lib/items/item-kind'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, requireCompanyScreen, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { lockRowsNamingUrl } from '@/lib/files/reuse-lock'
import { normalizeIdentifier } from '@/lib/uom/barcode'
import {
  assertItemIdentifierClaims,
  ensureItemBaseForEffectiveWhole,
  prelockItemNamespaces,
  writeItemIdentifierAudit,
} from '@/lib/uom/catalogue'
import type { UomQueryable } from '@/lib/uom/resolve'
import { uomErrorResponse } from '@/lib/uom/http'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { WORK_ORDER_RESERVING_STATUSES } from '@/lib/sales/stock-reservations'
import { uomError } from '@/lib/uom/errors'
import { parseAggregateBaseQuantityMills, parseBaseQuantityText } from '@/lib/uom/quantity'

// GET all items for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, itemsListSchema)
    if (!parsed.success) return parsed.response
    const { search, categoryId, warehouseId, expiringBefore, storageTemp, availableNow, includeInactive, inStockOnly, kind, page, pageSize, all, ids } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where clause (tenantId filter handled by RLS)
      const conditions = []
      // By default only return active items; items list page can pass includeInactive=true
      if (!includeInactive) {
        conditions.push(eq(items.isActive, true))
      }
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(items.name, `%${escaped}%`),
            ilike(items.sku, `%${escaped}%`),
            ilike(items.barcode, `%${escaped}%`),
            ilike(items.oemPartNumber, `%${escaped}%`),
            ilike(items.supplierPartNumber, `%${escaped}%`),
            ilike(items.pluCode, `%${escaped}%`),
            sql`${items.alternatePartNumbers}::text ILIKE ${'%' + escaped + '%'}`
          )
        )
      }
      if (ids) {
        const idList = ids.split(',').filter(id => id.match(/^[0-9a-f-]{36}$/i))
        if (idList.length > 0) {
          conditions.push(inArray(items.id, idList))
        }
      }
      if (categoryId) {
        conditions.push(eq(items.categoryId, categoryId))
      }
      // Salon station 4.2: the kind filter of the catalog.
      if (kind) {
        conditions.push(eq(items.kind, kind))
      }
      if (expiringBefore) {
        conditions.push(and(isNotNull(items.expiryDate), lte(items.expiryDate, expiringBefore)))
      }
      if (storageTemp) {
        conditions.push(eq(items.storageTemp, storageTemp))
      }
      if (availableNow) {
        // Filter items available at current time
        // Items with no availability window are always available
        // Items with availableFrom/availableTo are filtered by current time
        const currentTime = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' })
        conditions.push(
          or(
            // No availability window set - always available
            and(sql`${items.availableFrom} IS NULL`, sql`${items.availableTo} IS NULL`),
            // Within availability window
            and(
              sql`(${items.availableFrom} IS NULL OR ${items.availableFrom} <= ${currentTime}::time)`,
              sql`(${items.availableTo} IS NULL OR ${items.availableTo} >= ${currentTime}::time)`
            )
          )
        )
      }
      if (inStockOnly) {
        // Only show items that have stock in the selected warehouse (or in any
        // warehouse when none is selected), OR items that don't track stock.
        //
        // Station 1.9b, review round 2 (finding 3): the subquery read
        // `warehouse_stock` across the whole company, so `?inStockOnly=true`
        // was a stock oracle: with the ids of the warehouses of the other
        // branches (OD-7 hands them out for the transfer destination picker) a
        // scoped person inventoried the stock of another branch. The subquery
        // now joins the warehouse and applies the scope filter, whether a
        // warehouse was selected or not.
        //
        // Note: Use raw SQL column names inside EXISTS because Drizzle's
        // relational query builder (db.query.*.findMany with `with`)
        // misaliases column references from other tables.
        const inScopeBranch = warehouseBranchFilter(scopeOf(session), sql`w.branch_id`)
        conditions.push(
          or(
            eq(items.trackStock, false),
            sql`EXISTS (
              SELECT 1 FROM warehouse_stock ws
              JOIN warehouses w
                ON w.id = ws.warehouse_id
               AND w.tenant_id = ${session.user.tenantId}
              WHERE ws.item_id = ${items.id}
                AND CAST(ws.current_stock AS DECIMAL) > 0
                AND ${warehouseId ? sql`ws.warehouse_id = ${warehouseId}` : sql`TRUE`}
                AND ${inScopeBranch ?? sql`TRUE`}
            )`
          )
        )
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(items)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 200) // Max 200 per page (POS uses 200)
      const offset = all ? undefined : (page - 1) * pageSize

      // Get items with pagination
      const result = await db.query.items.findMany({
        where: whereClause,
        with: {
          category: true,
          supplier: true,
        },
        orderBy: (items, { asc }) => [asc(items.name)],
        limit,
        offset,
      })

      // Get reserved quantities from active work orders (warehouse-aware if warehouseId provided)
      // Station 1.9b: a scoped person sees the reservations of their own
      // branches only.
      const workOrderScope = branchFilter(scopeOf(session), workOrders.branchId)
      const workOrderReservedWhere = and(
        inArray(workOrders.status, [...WORK_ORDER_RESERVING_STATUSES]),
        warehouseId ? eq(workOrders.warehouseId, warehouseId) : undefined,
        workOrderScope
      )

      const reservedFromWorkOrders = await db
        .select({
          itemId: workOrderParts.itemId,
          reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
        })
        .from(workOrderParts)
        .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
        .where(workOrderReservedWhere)
        .groupBy(workOrderParts.itemId)

      // Get reserved quantities from non-expired held sales (cart items stored as JSONB) - warehouse-aware
      const heldSalesScope = branchFilter(scopeOf(session), heldSales.branchId)
      const heldSalesWhere = and(
        warehouseId ? eq(heldSales.warehouseId, warehouseId) : undefined,
        sql`${heldSales.expiresAt} > NOW()`,
        heldSalesScope
      )

      const heldSalesData = await db.query.heldSales.findMany({
        where: heldSalesWhere,
      })

      // Get reserved quantities from estimates with holdStock enabled - warehouse-aware
      // The estimates are warehouse-derived rows: a scoped person sees only
      // the estimates of the stock locations of their own branches.
      const estimateScope = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const estimatesReservedWhere = and(
        eq(insuranceEstimates.holdStock, true),
        warehouseId ? eq(insuranceEstimates.warehouseId, warehouseId) : undefined,
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
        estimateScope
          ? inArray(
              insuranceEstimates.id,
              db.select({ id: insuranceEstimates.id })
                .from(insuranceEstimates)
                .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
                .where(estimateScope)
            )
          : undefined
      )

      const reservedFromEstimates = await db
        .select({
          itemId: insuranceEstimateItems.itemId,
          reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
        })
        .from(insuranceEstimateItems)
        .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
        .where(estimatesReservedWhere)
        .groupBy(insuranceEstimateItems.itemId)

      // Create a map of itemId -> reserved base mills combining all sources
      const reservedMap = new Map<string, bigint>()
      const addReservedMills = (itemId: string, mills: bigint): void => {
        const current = reservedMap.get(itemId) ?? BigInt(0)
        reservedMap.set(itemId, current + mills)
      }

      // Add work order reservations
      for (const r of reservedFromWorkOrders) {
        addReservedMills(r.itemId, parseAggregateBaseQuantityMills(r.reservedQty, { allowNegative: false }))
      }

      // Add held sales reservations (parse JSONB cart items)
      for (const held of heldSalesData) {
        const cartItems = held.cartItems as Array<Record<string, unknown>>
        if (!Array.isArray(cartItems)) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
        }
        for (const item of cartItems) {
          if (typeof item !== 'object' || item === null || Array.isArray(item)) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
          }
          const itemId = item.itemId
          if (typeof itemId !== 'string' || itemId.length === 0) continue
          // The keys of the reservation map are the identifiers of the
          // database (lower case), so a held line that spells its item in
          // another letter case joins the same reservation.
          addReservedMills(itemId.toLowerCase(), readHeldLineBaseMills(item))
        }
      }

      // Add estimate reservations (with holdStock enabled)
      for (const r of reservedFromEstimates) {
        if (r.itemId) {
          addReservedMills(r.itemId, parseAggregateBaseQuantityMills(r.reservedQty, { allowNegative: false }))
        }
      }

      // Get stock data from warehouseStock table
      const warehouseStockMap = new Map<string, { currentMills: bigint; reservedMills: bigint; minStock: number; binLocation: string | null }>()
      const itemIds = result.map(item => item.id)

      if (itemIds.length > 0) {
        if (warehouseId) {
          // Get stock for specific warehouse
          const warehouseStockData = await db
            .select({
              itemId: warehouseStock.itemId,
              currentStock: warehouseStock.currentStock,
              reservedStock: warehouseStock.reservedStock,
              minStock: warehouseStock.minStock,
              binLocation: warehouseStock.binLocation,
            })
            .from(warehouseStock)
            .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, session.user.tenantId)))
            .where(
              and(
                eq(warehouseStock.tenantId, session.user.tenantId),
                eq(warehouseStock.warehouseId, warehouseId),
                inArray(warehouseStock.itemId, itemIds),
                warehouseBranchFilter(scopeOf(session), warehouses.branchId)
              )
            )

          for (const ws of warehouseStockData) {
            const currentMills = parseBaseQuantityText(ws.currentStock).mills
            const reservedMills = parseBaseQuantityText(ws.reservedStock || '0', { allowNegative: false }).mills
            warehouseStockMap.set(ws.itemId, {
              minStock: parseFloat(ws.minStock || '0'),
              binLocation: ws.binLocation,
              currentMills,
              reservedMills,
            })
          }
        } else {
          // Aggregate stock across ALL warehouses. Every row is validated by
          // itself (the single-row storage bound) and the sums accumulate as
          // unbounded bigints, so a sum of many rows never fails the bound of
          // one row.
          const aggregatedStockData = await db
            .select({
              itemId: warehouseStock.itemId,
              currentStock: warehouseStock.currentStock,
              reservedStock: warehouseStock.reservedStock,
              minStock: warehouseStock.minStock,
            })
            .from(warehouseStock)
            .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, session.user.tenantId)))
            .where(and(
              eq(warehouseStock.tenantId, session.user.tenantId),
              inArray(warehouseStock.itemId, itemIds),
              warehouseBranchFilter(scopeOf(session), warehouses.branchId)
            ))

          for (const ws of aggregatedStockData) {
            const existing = warehouseStockMap.get(ws.itemId)
            const currentMills = (existing?.currentMills ?? BigInt(0)) + parseBaseQuantityText(ws.currentStock).mills
            const reservedMills = (existing?.reservedMills ?? BigInt(0)) +
              parseBaseQuantityText(ws.reservedStock || '0', { allowNegative: false }).mills
            warehouseStockMap.set(ws.itemId, {
              minStock: Math.max(existing?.minStock ?? 0, parseFloat(ws.minStock || '0')),
              binLocation: null, // No single bin location when aggregating
              currentMills,
              reservedMills,
            })
          }
        }
      }

      // Check which items have stock movement history (for low-stock filter)
      const stockHistorySet = new Set<string>()
      if (itemIds.length > 0) {
        const stockHistoryData = await db
          .select({ itemId: stockMovements.itemId })
          .from(stockMovements)
          .where(and(
            inArray(stockMovements.itemId, itemIds),
            branchFilter(scopeOf(session), stockMovements.branchId)
          ))
          .groupBy(stockMovements.itemId)
        for (const row of stockHistoryData) {
          stockHistorySet.add(row.itemId)
        }
      }

      // Add reserved and available stock to each item
      const itemsWithReserved = result.map(item => {
        // Combine work order / held sale / estimate reservations with transfer reservations (8G)
        const otherReservedMills = reservedMap.get(item.id) ?? BigInt(0)
        const warehouseStockInfo = warehouseStockMap.get(item.id)
        const transferReservedMills = warehouseStockInfo?.reservedMills ?? BigInt(0)
        const reservedMills = otherReservedMills + transferReservedMills
        const currentMills = warehouseStockInfo?.currentMills ?? BigInt(0)
        const current = Number(currentMills) / 1000
        const otherReserved = Number(otherReservedMills) / 1000
        const transferReserved = Number(transferReservedMills) / 1000
        const reserved = Number(reservedMills) / 1000

        // Items that don't track stock should always appear available
        const available = item.trackStock
          ? Math.max(0, item.trackSerialNumbers
            ? availableSerialStock(current, transferReserved, otherReserved)
            : Number(currentMills > reservedMills ? currentMills - reservedMills : BigInt(0)) / 1000)
          : 999999

        return {
          ...item,
          currentStock: String(current), // Override with warehouse stock if applicable
          reservedStock: String(reserved),
          availableStock: String(available),
          minStock: String(warehouseStockInfo?.minStock ?? 0),
          hasStockHistory: stockHistorySet.has(item.id),
          // Include warehouse-specific fields if querying by warehouse
          ...(warehouseStockInfo ? {
            warehouseMinStock: String(warehouseStockInfo.minStock),
            warehouseBinLocation: warehouseStockInfo.binLocation,
          } : {}),
        }
      })

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(itemsWithReserved)
      }

      return NextResponse.json({
        data: itemsWithReserved,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/items', error)
    return NextResponse.json({ error: 'Failed to fetch items' }, { status: 500 })
  }
}

// POST create new item
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    // Execute with RLS tenant context
    let serviceCreated = false
    const response = await withTenantTransaction(session!, async (db, client) => {
      // Station 1.9b (review round 3, finding 1): the item catalog is shared
      // master data of the company, so the screen is company-only. A scoped
      // person is refused before the quota, before the body is read and
      // before any query (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const quotaError = await requireQuota(session!.user.tenantId, 'standard', undefined, db)
      if (quotaError) return quotaError

      const parsed = await validateBody(request, createItemSchema)
      if (!parsed.success) return parsed.response
      const {
        name, sku, barcode, categoryId, costPrice, sellingPrice, currentStock, minStock, unit, trackStock, trackBatches, trackSerialNumbers, requiresWholeQuantity,
        // Salon station 4.2
        kind, durationMinutes,
        // Auto parts fields
        oemPartNumber, alternatePartNumbers, brand, condition, reorderQty, binLocation,
        supplierId, supplierPartNumber, leadTimeDays, weight, dimensions, warrantyMonths, imageUrl, supersededBy,
        // Restaurant fields
        preparationTime, allergens, calories, isVegetarian, isVegan, isGlutenFree, spiceLevel, availableFrom, availableTo,
        // Supermarket fields
        pluCode, shelfLifeDays, storageTemp, expiryDate,
        // Gift card
        isGiftCard,
        // Tax template
        taxTemplateId,
      } = parsed.data

      // Salon station 4.2: a service has a duration and is never stock-tracked.
      // The rules are checked before anything is written.
      const kindResult = resolveItemKind({
        kind,
        durationMinutes,
        trackStock,
        trackBatches,
        trackSerialNumbers,
        currentStock,
        minStock,
        reorderQty,
        binLocation,
      })
      if (!kindResult.ok) {
        return NextResponse.json({ error: kindResult.error }, { status: 400 })
      }
      const isService = kindResult.kind === 'service'
      // Station 6.1: serial tracking always requires whole physical quantities.
      const effectiveWhole = isService ? false : Boolean(trackSerialNumbers || requiresWholeQuantity)
      const normalizedBarcode = normalizeIdentifier(barcode)
      const normalizedPlu = normalizeIdentifier(pluCode)

      // The currency of the tenant decides the number of decimals of every price below.
      const currency = await getTenantCurrency(db, session!.user.tenantId)

      // The currency is known now, so the prices are checked against it: a third decimal
      // is refused for a two-decimal currency and accepted for a three-decimal one.
      const sellingPriceAmount = parseMoneyInput(toAmountText(sellingPrice), currency)
      if (!sellingPriceAmount.ok) {
        return NextResponse.json(
          { error: `Selling price is not valid for ${currency}: ${sellingPriceAmount.reason}` },
          { status: 400 },
        )
      }

      const costPriceAmount = costPrice !== undefined
        ? parseMoneyInput(toAmountText(costPrice), currency)
        : null
      if (costPriceAmount && !costPriceAmount.ok) {
        return NextResponse.json(
          { error: `Cost price is not valid for ${currency}: ${costPriceAmount.reason}` },
          { status: 400 },
        )
      }

      // Pre-check SKU uniqueness for fast UX feedback (RLS scopes the query)
      if (sku) {
        const existingSku = await db.query.items.findFirst({
          where: eq(items.sku, sku),
        })
        if (existingSku) {
          return NextResponse.json({ error: 'An item with this SKU already exists' }, { status: 400 })
        }
      }


      // Create item in transaction with re-verification to prevent race conditions
      const newItem = await db.transaction(async (tx) => {
        // Re-verify SKU uniqueness inside transaction
        if (sku) {
          const existingSkuInTx = await tx.query.items.findFirst({
            where: eq(items.sku, sku),
          })
          if (existingSkuInTx) {
            throw new Error('DUPLICATE_SKU')
          }
        }

        // Station 6.1 (FR-073..FR-076): the tenant identifier namespace is
        // locked in sorted order before the item is inserted, and all three
        // identifier sources are rechecked under the lock.
        await prelockItemNamespaces(
          client as unknown as UomQueryable,
          session!.user.tenantId,
          [normalizedBarcode, normalizedPlu],
          [unit || 'pcs'],
        )
        await assertItemIdentifierClaims(
          client as unknown as UomQueryable,
          session!.user.tenantId,
          null,
          normalizedBarcode,
          normalizedPlu,
        )

        // QA-021 (fix round 3): the supplier of an item has to be a supplier of
        // this company. A picker that showed another kind of record (a customer,
        // an id of another company) must not be able to write that id into
        // items.supplierId, so the row is checked inside the transaction that
        // writes the item.
        if (supplierId) {
          const [supplier] = await tx
            .select({ id: suppliers.id })
            .from(suppliers)
            .where(and(
              eq(suppliers.id, supplierId),
              eq(suppliers.tenantId, session!.user.tenantId)
            ))
            .limit(1)
          if (!supplier) {
            throw new Error('INVALID_SUPPLIER')
          }
        }

        // If initial stock, minStock, reorderQty, or binLocation provided, create warehouseStock entry in default warehouse
        const initialStock = currentStock || 0
        const initialMinStock = minStock || 0
        const initialReorderQty = reorderQty || null
        const initialBinLocation = binLocation || null

        // The initial stock of the item lands in the default stock location,
        // so that location has to be inside the scope of the person BEFORE
        // anything is written (station 1.9b). The item itself is master data
        // every branch shares.
        const needsInitialStock = !isService && (initialStock > 0 || initialMinStock > 0 || initialReorderQty || initialBinLocation)
        let defaultWarehouse: { id: string; branchId: string } | undefined
        if (needsInitialStock) {
          const [warehouse] = await tx.select({ id: warehouses.id, branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.isDefault, true),
              eq(warehouses.isActive, true)
            ))
            .limit(1)
          defaultWarehouse = warehouse
          // A scoped person may write the initial stock only in a stock
          // location of their own branch.
          if (warehouse) requireBranchAccess(scopeOf(session!), warehouse.branchId)
        }

        const finalCategoryId = categoryId || null

        // The image comes from the body, so it is proven before the item is
        // written: it has to be an address of the storage of this deployment
        // that a trusted row of this company names, and every row that names
        // it is locked. The row stores the canonical form of the URL.
        let storedImageUrl: string | null = null
        if (imageUrl) {
          const proven = await lockRowsNamingUrl(tx as unknown as TenantDb, session!.user.tenantId, imageUrl)
          if (!proven) {
            throw new Error('INVALID_IMAGE_URL')
          }
          storedImageUrl = proven
        }

        const [item] = await tx.insert(items).values({
          tenantId: session!.user.tenantId,
          name,
          sku: sku || null,
          barcode: normalizedBarcode,
          categoryId: finalCategoryId,
          costPrice: costPriceAmount ? toDbAmount(costPriceAmount.value, currency, { integerDigits: 11 }) : '0',
          sellingPrice: toDbAmount(sellingPriceAmount.value, currency, { integerDigits: 11 }),
          unit: unit || 'pcs',
          // A service is never stock-tracked, so the three flags are forced off.
          trackStock: isService ? false : (trackStock !== undefined ? trackStock : true),
          trackBatches: isService ? false : (trackBatches || false),
          trackSerialNumbers: isService ? false : (trackSerialNumbers || false),
          requiresWholeQuantity: effectiveWhole,
          // Salon station 4.2
          kind: kindResult.kind,
          durationMinutes: kindResult.durationMinutes,
          isActive: true,
          // Auto parts fields
          oemPartNumber: oemPartNumber || null,
          alternatePartNumbers: alternatePartNumbers || null,
          brand: brand || null,
          condition: condition || 'new',
          supplierId: supplierId || null,
          supplierPartNumber: supplierPartNumber || null,
          leadTimeDays: leadTimeDays || null,
          weight: weight ? String(weight) : null,
          dimensions: dimensions || null,
          warrantyMonths: warrantyMonths || null,
          imageUrl: storedImageUrl,
          supersededBy: supersededBy || null,
          // Restaurant fields
          preparationTime: preparationTime || null,
          allergens: allergens || null,
          calories: calories || null,
          isVegetarian: isVegetarian || false,
          isVegan: isVegan || false,
          isGlutenFree: isGlutenFree || false,
          spiceLevel: spiceLevel || null,
          availableFrom: availableFrom || null,
          availableTo: availableTo || null,
          // Supermarket fields
          pluCode: normalizedPlu,
          shelfLifeDays: shelfLifeDays || null,
          storageTemp: storageTemp || null,
          expiryDate: expiryDate || null,
          // Gift card
          isGiftCard: isGiftCard || false,
          // Tax template
          taxTemplateId: taxTemplateId || null,
        }).returning()

        // Station 6.1: an item that requires whole quantities starts with a
        // whole base increment, whichever trigger created its base mapping.
        await ensureItemBaseForEffectiveWhole(
          client as unknown as UomQueryable,
          session!.user.tenantId,
          item.id,
          effectiveWhole,
        )

        if (defaultWarehouse) {
          await tx.insert(warehouseStock).values({
            tenantId: session!.user.tenantId,
            warehouseId: defaultWarehouse.id,
            itemId: item.id,
            currentStock: String(initialStock),
            minStock: String(initialMinStock),
            reorderQty: initialReorderQty ? String(initialReorderQty) : null,
            binLocation: initialBinLocation,
          })
        }

        // Station 6.1 (FR-012/FR-076): identifier assignments are audited
        // with actor, time and previous/new values.
        if (normalizedBarcode || normalizedPlu) {
          await writeItemIdentifierAudit(client as unknown as UomQueryable, {
            tenantId: session!.user.tenantId,
            userId: session!.user.id ?? null,
            action: 'create',
            itemId: item.id,
            itemName: item.name,
            previous: { barcode: null, pluCode: null },
            next: { barcode: normalizedBarcode, pluCode: normalizedPlu },
          })
        }

        return item
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'item', 'created', newItem.id)

      serviceCreated = newItem.kind === 'service'
      return NextResponse.json(newItem)
    })
    if (response.ok && serviceCreated) broadcastChange(session!.user.tenantId, 'service', 'created', 'catalogue-invalidation')
    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/items', error)
    const message = error instanceof Error ? error.message : ''

    // A price that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    // The check constraints of the service rules are the backstop of the
    // route, so their refusal is a bad request as well.
    if (isItemKindCheckViolation(error)) {
      return NextResponse.json({
        error: 'The item breaks the rules of a service: it needs a duration and cannot be stock-tracked.',
      }, { status: 400 })
    }

    // Handle specific race condition errors
    if (message === 'DUPLICATE_SKU') {
      return NextResponse.json({ error: 'An item with this SKU already exists' }, { status: 400 })
    }
    if (message === 'INVALID_SUPPLIER') {
      return NextResponse.json({ error: 'The supplier was not found in this company' }, { status: 400 })
    }
    if (message === 'INVALID_IMAGE_URL') {
      return NextResponse.json(
        { error: 'The image is not stored by this company. Upload the image again.', code: 'INVALID_IMAGE_URL' },
        { status: 400 },
      )
    }

    return NextResponse.json({ error: 'Failed to create item' }, { status: 500 })
  }
}
