import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { items, saleItems, workOrderParts, heldSales, layawayItems, purchaseItems, purchaseOrderItems, stockMovements, warehouseStock, itemCostHistory, warehouses, itemBatches, itemSerialNumbers, suppliers, commissionServiceOverrides, taxTemplates } from '@/lib/db/schema'
import { eq, and, sql, ne } from 'drizzle-orm'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { serviceAppointmentLines, serviceBookingBuffers } from '@/lib/db/schema'
import { hasBookingConstraint } from '@/lib/appointments/booking/http'
import { checkPriceChangeAnomalies } from '@/lib/ai/anomaly-detector'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateItemSchema } from '@/lib/validation/schemas/items'
import { deleteFromR2, keyFromUrl } from '@/lib/files'
import { deleteFilesByDocument } from '@/lib/utils/file-cleanup'
import { adjustFileStorage } from '@/lib/db/storage-quota'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { resolveItemKind, isItemKindCheckViolation } from '@/lib/items/item-kind'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { COMPANY_SCOPE, requireCompanyScreen, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { lockKeysOfUrls, lockRowsNamingUrl } from '@/lib/files/reuse-lock'
import { normalizeIdentifier } from '@/lib/uom/barcode'
import {
  applyItemBaseLabelChange,
  assertItemIdentifierClaims,
  assertWholeQuantityMappings,
  bumpDerivedPrices,
  lockItemUnits,
  prelockItemNamespaces,
  writeItemIdentifierAudit,
} from '@/lib/uom/catalogue'
import type { UomQueryable } from '@/lib/uom/resolve'
import { uomErrorResponse } from '@/lib/uom/http'
import { uomError } from '@/lib/uom/errors'

// GET single item
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const item = await db.query.items.findFirst({
        where: eq(items.id, id),
        with: {
          category: true,
          supplier: true,
        },
      })

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Get aggregated stock from all warehouses (RLS scopes the query)
      const [stockData] = await db
        .select({
          totalStock: sql<string>`COALESCE(SUM(CAST(${warehouseStock.currentStock} AS DECIMAL)), 0)`,
          maxMinStock: sql<string>`COALESCE(MAX(CAST(${warehouseStock.minStock} AS DECIMAL)), 0)`,
        })
        .from(warehouseStock)
        .leftJoin(warehouses, eq(warehouseStock.warehouseId, warehouses.id))
        .where(and(
          eq(warehouseStock.itemId, id),
          // Station 1.9b: a scoped person sees the stock of the stock
          // locations of their own branches only.
          warehouseBranchFilter(scopeOf(session), warehouses.branchId)
        ))

      return NextResponse.json({
        ...item,
        currentStock: stockData?.totalStock || '0',
        minStock: stockData?.maxMinStock || '0',
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/items/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch item' }, { status: 500 })
  }
}

// PUT update item
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    // The image this update takes off the item, released after the commit of
    // the whole request (withTenant is the outer transaction).
    let releasedImage: { url: string; size: number } | null = null
    let serviceChanged = false
    const response = await withTenantTransaction(session!, async (db, client) => {
      // Station 1.9b (review round 3, finding 1): the item catalog is shared
      // master data of the company, so the screen is company-only. A scoped
      // person is refused before the body is read and before any query
      // (B7, OD-3): the price, the kind and the active flag of an item are
      // changed for every branch at once.
      requireCompanyScreen(scopeOf(session!))

      // imageUrl keeps its null and "": an omitted image stays, an explicit null
      // or "" removes it. Every other field keeps the rules of the validator.
      const parsed = await validateBody(request, updateItemSchema, { preserveBlankFields: ['imageUrl'] })
      if (!parsed.success) return parsed.response
      const {
        name, sku, barcode, categoryId, costPrice, sellingPrice, unit, isActive, trackStock, trackBatches, trackSerialNumbers, requiresWholeQuantity, expectedUpdatedAt,
        // Stock fields: they are read to refuse a service, never written for a product.
        currentStock, minStock, reorderQty, binLocation,
        // Salon station 4.2
        kind, durationMinutes,
        // Auto parts fields
        oemPartNumber, alternatePartNumbers, brand, condition,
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

      // Capture old prices before transaction for anomaly detection
      let oldSellingPrice = 0
      let oldCostPrice = 0

      // Use transaction with FOR UPDATE to prevent race conditions
      const result = await db.transaction(async (tx) => {
        // The image of the body names an object of the bucket: the lock of its
        // key is the FIRST lock of this transaction, before the row of the item
        // (round-2 review of fix/body-url-lock). A release of that key takes
        // the same lock before it reads, and every other writer that names the
        // key takes it before its own row, so the two can never wait for each
        // other. The image the item carries now is not locked: it is known only
        // after the row is read, and the update writes nothing to it.
        if (imageUrl) {
          await lockKeysOfUrls(tx as unknown as TenantDb, session!.user.tenantId, [imageUrl])
        }

        // Station 6.1 (LOCK_ORDER 10a then 11a): discover the identifiers and
        // unit labels this update touches, lock their namespaces in sorted
        // order, then lock the item row and verify the discovery is current.
        const [discovery] = await tx
          .select()
          .from(items)
          .where(and(eq(items.id, id), eq(items.tenantId, session!.user.tenantId)))
        if (!discovery) {
          throw new Error('NOT_FOUND')
        }
        const discoveryBarcode = normalizeIdentifier(discovery.barcode)
        const discoveryPlu = normalizeIdentifier(discovery.pluCode)
        const finalBarcode = normalizeIdentifier(barcode)
        const finalPlu = pluCode === undefined ? discoveryPlu : normalizeIdentifier(pluCode)
        await prelockItemNamespaces(
          client as unknown as UomQueryable,
          session!.user.tenantId,
          [discoveryBarcode, discoveryPlu, finalBarcode, finalPlu],
          unit === undefined ? [discovery.unit] : [discovery.unit, unit],
        )

        // Lock and get current item (RLS scopes the query)
        const [currentItem] = await tx
          .select()
          .from(items)
          .where(and(eq(items.id, id), eq(items.tenantId, session!.user.tenantId)))
          .for('update')

        if (!currentItem) {
          throw new Error('NOT_FOUND')
        }
        if (
          normalizeIdentifier(currentItem.barcode) !== discoveryBarcode
          || normalizeIdentifier(currentItem.pluCode) !== discoveryPlu
        ) {
          throw uomError('UOM_CONFIG_STALE')
        }

        // Store old prices for post-update anomaly detection
        oldSellingPrice = Number(moneyText(currentItem.sellingPrice || '0', currency))
        oldCostPrice = Number(moneyText(currentItem.costPrice || '0', currency))

        // An omitted image is unchanged (a client that does not send the field
        // no longer clears the image). null or "" removes it; another url
        // replaces it. The image taken off is released after the commit.
        let nextImageUrl = imageUrl === undefined ? currentItem.imageUrl : (imageUrl || null)

        // The image comes from the body, so it has to be an address of the
        // storage of this deployment that a trusted row of this company names,
        // and every row that names it is locked before the item is written: a
        // release of that object waits for this commit and its reference scan
        // then keeps the object. The URL the item already carries is NOT
        // checked: the form resends it on every save, nothing is written to
        // the image, and a row another writer holds must never refuse the
        // update of the item. null and "" remove the image and are not a URL.
        if (imageUrl && imageUrl !== currentItem.imageUrl) {
          const proven = await lockRowsNamingUrl(tx as unknown as TenantDb, session!.user.tenantId, imageUrl)
          if (!proven) {
            throw new Error('INVALID_IMAGE_URL')
          }
          nextImageUrl = proven
        }
        // A removal also clears a size an older update left behind on a row
        // without an image (PR #250 review, P2).
        const imageChanged = nextImageUrl !== currentItem.imageUrl
          || (imageUrl !== undefined && !imageUrl && currentItem.imageSize != null)
        if (imageChanged && (currentItem.imageUrl || currentItem.imageSize)) {
          releasedImage = { url: currentItem.imageUrl ?? '', size: currentItem.imageSize || 0 }
        }

        // Optimistic locking - check if record was modified since client fetched it
        if (expectedUpdatedAt) {
          const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
          const serverUpdatedAt = currentItem.updatedAt ? new Date(currentItem.updatedAt).getTime() : 0
          if (serverUpdatedAt > clientUpdatedAt) {
            throw new Error('CONFLICT')
          }
        }

        // Check for duplicate SKU (excluding current item) - RLS scopes
        if (sku) {
          const existingSku = await tx.query.items.findFirst({
            where: and(
              eq(items.sku, sku),
              ne(items.id, id)
            ),
          })
          if (existingSku) {
            throw new Error('DUPLICATE_SKU')
          }
        }

        // Salon station 4.2: a service has a duration and is never
        // stock-tracked. The kind of the item is the kind it has today unless
        // the request names another one.
        // A service that is not changed keeps the duration it has, so a
        // client that edits the price of a service does not have to repeat
        // the duration.
        const kindUnchanged = kind === undefined || kind === null || kind === currentItem.kind
        const effectiveDuration = durationMinutes === undefined && kindUnchanged && currentItem.kind === 'service'
          ? currentItem.durationMinutes
          : durationMinutes

        const kindResult = resolveItemKind({
          kind,
          durationMinutes: effectiveDuration,
          trackStock,
          trackBatches,
          trackSerialNumbers,
          currentStock,
          minStock,
          reorderQty,
          binLocation,
        }, currentItem.kind)
        if (!kindResult.ok) {
          throw new Error(`ITEM_KIND:${kindResult.error}`)
        }

        // A product that becomes a service may not keep stock, batches or
        // serial numbers: they would contradict the rules of a service.
        if (kindResult.kind === 'service' && currentItem.kind !== 'service') {
          // The stock is checked row by row: a sum would let a positive
          // row and a negative row cancel each other out.
          const [stockRow] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(warehouseStock)
            .where(and(
              eq(warehouseStock.tenantId, session!.user.tenantId),
              eq(warehouseStock.itemId, id),
              sql`CAST(${warehouseStock.currentStock} AS DECIMAL) <> 0 OR CAST(${warehouseStock.reservedStock} AS DECIMAL) <> 0`
            ))

          const [batchRow] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(itemBatches)
            .where(and(
              eq(itemBatches.tenantId, session!.user.tenantId),
              eq(itemBatches.itemId, id)
            ))

          const [serialRow] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(itemSerialNumbers)
            .where(and(
              eq(itemSerialNumbers.tenantId, session!.user.tenantId),
              eq(itemSerialNumbers.itemId, id)
            ))

          const hasStock = (stockRow?.count ?? 0) > 0
          const hasBatches = (batchRow?.count ?? 0) > 0
          const hasSerials = (serialRow?.count ?? 0) > 0

          if (hasStock || hasBatches || hasSerials) {
            throw new Error('ITEM_KIND:This item still has stock, batches or serial numbers, so it cannot become a service.')
          }
        }

        // Station 6.1: identifier claims are checked under the tenant locks;
        // a base label change replaces only an unused single-mapping base.
        const finalTrackSerialNumbers = kindResult.kind === 'service'
          ? false
          : (trackSerialNumbers !== undefined ? Boolean(trackSerialNumbers) : Boolean(currentItem.trackSerialNumbers))
        const finalRequiresWholeQuantity = kindResult.kind === 'service'
          ? false
          : Boolean(finalTrackSerialNumbers || (requiresWholeQuantity !== undefined
            ? requiresWholeQuantity
            : currentItem.requiresWholeQuantity))

        if (finalBarcode !== discoveryBarcode || finalPlu !== discoveryPlu) {
          await assertItemIdentifierClaims(
            client as unknown as UomQueryable,
            session!.user.tenantId,
            id,
            finalBarcode,
            finalPlu,
          )
        }

        let finalUnitLabel = currentItem.unit || 'pcs'
        const tenantDb = tx as unknown as TenantDb
        // Station 0189: follow tax_templates -> tenant_usage (slot 12) before
        // applyItemBaseLabelChange can write tracked UOM/audit rows.
        if (taxTemplateId) {
          await tx.select({ id: taxTemplates.id }).from(taxTemplates)
            .where(and(eq(taxTemplates.tenantId, session!.user.tenantId), eq(taxTemplates.id, taxTemplateId)))
            .for('key share')
            .limit(1)
        }
        await lockItemUnits(tenantDb, session!.user.tenantId, [id], unit === undefined ? [] : [unit || 'pcs'])
        let switched = false
        if (unit !== undefined) {
          finalUnitLabel = unit || 'pcs'
          const change = await applyItemBaseLabelChange(
            client as unknown as UomQueryable,
            { tenantId: session!.user.tenantId, userId: session!.user.id ?? null },
            {
              itemId: id,
              itemName: currentItem.name,
              desiredLabel: finalUnitLabel,
              effectiveWhole: finalRequiresWholeQuantity,
              previousUnitLabel: currentItem.unit || 'pcs',
              previousRequiresWholeQuantity: Boolean(currentItem.requiresWholeQuantity),
            },
          )
          switched = change.switched
        }
        await assertWholeQuantityMappings(
          client as unknown as UomQueryable,
          session!.user.tenantId,
          id,
          finalRequiresWholeQuantity,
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

        const [updated] = await tx.update(items)
          .set({
            name,
            sku: sku || null,
            barcode: finalBarcode,
            categoryId: categoryId || null,
            costPrice: costPriceAmount ? toDbAmount(costPriceAmount.value, currency, { integerDigits: 11 }) : '0',
            sellingPrice: toDbAmount(sellingPriceAmount.value, currency, { integerDigits: 11 }),
            unit: finalUnitLabel,
            isActive: isActive !== undefined ? isActive : true,
            // A service is never stock-tracked, so the three flags are forced off.
            trackStock: kindResult.kind === 'service' ? false : (trackStock !== undefined ? trackStock : true),
            trackBatches: kindResult.kind === 'service' ? false : (trackBatches !== undefined ? trackBatches : undefined),
            trackSerialNumbers: finalTrackSerialNumbers,
            requiresWholeQuantity: finalRequiresWholeQuantity,
            // Salon station 4.2
            kind: kindResult.kind,
            // A service that becomes a product loses its duration.
            durationMinutes: kindResult.durationMinutes,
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
            imageUrl: imageChanged ? nextImageUrl : undefined,
            imageSize: imageChanged ? null : undefined,
            supersededBy: supersededBy || null,
            // Restaurant fields
            preparationTime: preparationTime !== undefined ? (preparationTime || null) : undefined,
            allergens: allergens !== undefined ? (allergens || null) : undefined,
            calories: calories !== undefined ? (calories || null) : undefined,
            isVegetarian: isVegetarian !== undefined ? isVegetarian : undefined,
            isVegan: isVegan !== undefined ? isVegan : undefined,
            isGlutenFree: isGlutenFree !== undefined ? isGlutenFree : undefined,
            spiceLevel: spiceLevel !== undefined ? (spiceLevel || null) : undefined,
            availableFrom: availableFrom !== undefined ? (availableFrom || null) : undefined,
            availableTo: availableTo !== undefined ? (availableTo || null) : undefined,
            // Supermarket fields
            pluCode: finalPlu,
            shelfLifeDays: shelfLifeDays !== undefined ? (shelfLifeDays || null) : undefined,
            storageTemp: storageTemp !== undefined ? (storageTemp || null) : undefined,
            expiryDate: expiryDate !== undefined ? (expiryDate || null) : undefined,
            // Gift card
            isGiftCard: isGiftCard !== undefined ? isGiftCard : undefined,
            // Tax template
            taxTemplateId: taxTemplateId !== undefined ? (taxTemplateId || null) : undefined,
            updatedAt: new Date(),
          })
          .where(and(eq(items.id, id), eq(items.tenantId, session!.user.tenantId)))
          .returning()
        if (!switched) {
          await bumpDerivedPrices(tenantDb, session!.user.tenantId, id, currentItem.sellingPrice, updated.sellingPrice)
        }

        // Station 6.1 (FR-012/FR-076): an identifier change is audited with
        // actor, time and previous/new values.
        if (finalBarcode !== discoveryBarcode || finalPlu !== discoveryPlu) {
          await writeItemIdentifierAudit(client as unknown as UomQueryable, {
            tenantId: session!.user.tenantId,
            userId: session!.user.id ?? null,
            action: 'update',
            itemId: id,
            itemName: currentItem.name,
            previous: { barcode: discoveryBarcode, pluCode: discoveryPlu },
            next: { barcode: finalBarcode, pluCode: finalPlu },
          })
        }

        // Log cost change if costPrice was manually adjusted
        const newCostPriceText = costPriceAmount ? costPriceAmount.value : '0'
        const newCostPriceVal = Number(moneyText(newCostPriceText, currency))
        if (oldCostPrice !== newCostPriceVal) {
          // Get total stock across all warehouses for context
          const [stockData] = await tx
            .select({ totalStock: sql<string>`COALESCE(SUM(CAST(${warehouseStock.currentStock} AS DECIMAL)), 0)` })
            .from(warehouseStock)
            .leftJoin(warehouses, eq(warehouseStock.warehouseId, warehouses.id))
            // Station 1.9b (review round 3, finding 1): the write is
            // company-only, so the stock of the cost history is the stock of
            // the whole company. A per-branch sum would write a partial
            // balance into a company-wide record.
            .where(eq(warehouseStock.itemId, id))

          const totalStock = parseFloat(stockData?.totalStock || '0')

          await tx.insert(itemCostHistory).values({
            tenantId: session!.user.tenantId,
            itemId: id,
            source: 'manual_adjustment',
            previousCostPrice: toDbAmount(oldCostPrice, currency, { integerDigits: 11 }),
            newCostPrice: toDbAmount(newCostPriceVal, currency, { integerDigits: 11 }),
            stockBefore: totalStock.toString(),
            stockAfter: totalStock.toString(),
            notes: 'Manual cost price adjustment',
            createdBy: session!.user.id,
          })
        }

        serviceChanged = currentItem.kind === 'service' || updated.kind === 'service'
        return updated
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'item', 'updated', id)

      // AI: Price change anomaly detection (fire-and-forget)
      const newSellingPrice = Number(moneyText(sellingPriceAmount.value, currency))
      const newCostPrice = Number(moneyText(costPriceAmount ? costPriceAmount.value : '0', currency))
      if (oldSellingPrice !== newSellingPrice || oldCostPrice !== newCostPrice) {
        checkPriceChangeAnomalies(COMPANY_SCOPE, session!.user.tenantId, {
          itemId: id,
          itemName: name,
          oldSellingPrice,
          newSellingPrice,
          oldCostPrice,
          newCostPrice,
          changedBy: session!.user.name || undefined,
        })
      }

      return NextResponse.json(result)
    })
    const released = releasedImage as { url: string; size: number } | null
    if (released) {
      if (released.size) {
        await adjustFileStorage(session!.user.tenantId, -released.size)
          .catch((err) => logError('api/items/[id] storage counter', err))
      }
      if (released.url) {
        // The image route stores every image of an item under one key, so a new
        // upload can name the very object released here. Both lock the row of
        // the item: the release looks again under the lock and keeps an object
        // the row names by then (PR #250 review, P1).
        // The scan runs in this transaction: holding the lock while waiting
        // for a second connection could drain the pool (PR #250 verify, P2).
        const tenantId = session!.user.tenantId
        // The screen is company-only (requireCompanyScreen above), so the
        // session reads every branch of the tenant, as the scan needs.
        await withTenant(session!, async (db) => {
          // The key of the image this update took off is the FIRST lock of
          // this transaction, before the row of the item (round-3 review of
          // fix/body-url-lock): a writer that names that key takes the same
          // lock before it locks the row, so the two can never wait for each
          // other. The row is read again under both locks.
          await lockKeysOfUrls(db, tenantId, [released.url])
          const [row] = await db.select({ imageUrl: items.imageUrl }).from(items)
            .where(and(eq(items.id, id), eq(items.tenantId, tenantId)))
            .for('update')
          if (row?.imageUrl === released.url) return
          await deleteObjectIfUnreferenced(tenantId, released.url, session!.user.tenantSlug, 'items.image_update', { db })
        }).catch((err) => logError('api/items/[id] image release', err))
      }
    }
    if (response.ok && serviceChanged) broadcastChange(session!.user.tenantId, 'service', 'updated', 'catalogue-invalidation')
    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/items/[id]', error)
    const message = error instanceof Error ? error.message : ''

    // A price that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    // The rules of a service that the request breaks.
    if (message.startsWith('ITEM_KIND:')) {
      return NextResponse.json({ error: message.slice('ITEM_KIND:'.length) }, { status: 400 })
    }

    // The check constraints of the service rules are the backstop of the
    // route, so their refusal is a bad request as well.
    if (isItemKindCheckViolation(error)) {
      return NextResponse.json({
        error: 'The item breaks the rules of a service: it needs a duration and cannot be stock-tracked.',
      }, { status: 400 })
    }

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    }
    if (message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This item was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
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

    return NextResponse.json({ error: 'Failed to update item' }, { status: 500 })
  }
}

// DELETE item
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const tenantId = session!.user.tenantId

    // Execute with RLS tenant context
    let serviceDeleted = false
    const response = await withTenant(session!, async (db) => {
      // Station 1.9b, B11: the references of the item are spread over the
      // branches of the company. A scoped session cannot see the references
      // of the other branches, so it must not delete master data: the
      // screen is refused before any read.
      requireCompanyScreen(scopeOf(session!))

      const itemWhere = and(eq(items.tenantId, tenantId), eq(items.id, id))
      const [locked] = await db.select({ id: items.id }).from(items).where(itemWhere).for('update')
      if (!locked) return NextResponse.json({ error: 'Item not found' }, { status: 404 })

      // Check for dependencies before deletion (RLS scopes all queries)
      const dependencies: string[] = []
      const [buffer] = await db.select({ id: serviceBookingBuffers.itemId }).from(serviceBookingBuffers)
        .where(and(eq(serviceBookingBuffers.tenantId, tenantId), eq(serviceBookingBuffers.itemId, id))).limit(1)
      const [line] = await db.select({ id: serviceAppointmentLines.itemId }).from(serviceAppointmentLines)
        .where(and(eq(serviceAppointmentLines.tenantId, tenantId), eq(serviceAppointmentLines.itemId, id))).limit(1)
      if (buffer) dependencies.push('service booking buffer')
      if (line) dependencies.push('service appointment history')

      // Check for sale items (historical data)
      const [itemSales] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(saleItems)
        .where(eq(saleItems.itemId, id))
      if (itemSales?.count > 0) {
        dependencies.push(`${itemSales.count} sale record(s)`)
      }

      // Check for work order parts
      const [itemWorkOrders] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(workOrderParts)
        .where(eq(workOrderParts.itemId, id))
      if (itemWorkOrders?.count > 0) {
        dependencies.push(`${itemWorkOrders.count} work order part(s)`)
      }

      // Check for held sales containing this item
      const [itemHeldSales] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(heldSales)
        .where(sql`${heldSales.cartItems}::jsonb @> ${JSON.stringify([{ itemId: id }])}::jsonb`)
      if (itemHeldSales?.count > 0) {
        dependencies.push(`${itemHeldSales.count} held sale(s)`)
      }

      // Check for active layaway items
      const [itemLayaways] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(layawayItems)
        .where(eq(layawayItems.itemId, id))
      if (itemLayaways?.count > 0) {
        dependencies.push(`${itemLayaways.count} layaway item(s)`)
      }

      // Check for purchase items (purchase history)
      const [itemPurchases] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(purchaseItems)
        .where(eq(purchaseItems.itemId, id))
      if (itemPurchases?.count > 0) {
        dependencies.push(`${itemPurchases.count} purchase record(s)`)
      }

      // Check for purchase order items
      const [itemPOItems] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.itemId, id))
      if (itemPOItems?.count > 0) {
        dependencies.push(`${itemPOItems.count} purchase order(s)`)
      }

      // Check for stock movements (stock history)
      const [itemStockMoves] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(stockMovements)
        .where(eq(stockMovements.itemId, id))
      if (itemStockMoves?.count > 0) {
        dependencies.push(`${itemStockMoves.count} stock movement(s)`)
      }

      // Check for commission service overrides (station 4.4): a service
      // that carries an override of a staff member cannot be deleted, and
      // the reader is told to deactivate it instead of the delete failing
      // with the foreign key.
      const [itemOverrides] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(commissionServiceOverrides)
        .where(
          and(
            eq(commissionServiceOverrides.tenantId, tenantId),
            eq(commissionServiceOverrides.serviceId, id),
          ),
        )
      if (itemOverrides?.count > 0) {
        dependencies.push(`${itemOverrides.count} commission override(s)`)
      }

      // If there are dependencies, prevent deletion but suggest deactivation
      if (dependencies.length > 0) {
        return NextResponse.json({
          error: `Cannot delete item. Item is used in: ${dependencies.join(', ')}. Consider deactivating the item instead to preserve historical records.`,
          dependencies,
          suggestion: 'deactivate'
        }, { status: 400 })
      }

      // Get item before deletion to clean up R2 files
      const item = await db.query.items.findFirst({
        where: itemWhere,
        columns: { id: true, imageUrl: true, imageSize: true },
      })

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      const [deleted] = await db.delete(items)
        .where(itemWhere)
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Clean up item image from R2
      if (item.imageUrl) {
        const key = keyFromUrl(item.imageUrl)
        if (key) {
          try { await deleteFromR2(key) } catch { /* ignore */ }
        }
      }

      // Subtract item image from file storage counter (bypasses files table)
      if (item.imageSize) {
        adjustFileStorage(tenantId, -item.imageSize).catch(() => {})
      }

      // Clean up any files attached via files table
      deleteFilesByDocument(tenantId, 'item', id, session!.user.tenantSlug).catch(() => {})

      // Broadcast the change to connected clients
      logAndBroadcast(tenantId, 'item', 'deleted', id)
      serviceDeleted = deleted.kind === 'service'

      return NextResponse.json({ success: true })
    })
    if (response.ok && serviceDeleted) broadcastChange(tenantId, 'service', 'deleted', 'catalogue-invalidation')
    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    if (hasBookingConstraint(error, '23503', ['service_booking_buffers_item_fk', 'service_appointment_lines_item_fk'])) {
      return NextResponse.json({ error: 'Item has booking dependencies', suggestion: 'deactivate' }, { status: 409 })
    }
    logError('api/items/[id]', error)
    return NextResponse.json({ error: 'Failed to delete item' }, { status: 500 })
  }
}
