import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { wasteLog, items } from '@/lib/db/schema'
import { eq, and, ilike, sql, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { resolveUserIdRequired } from '@/lib/auth/resolve-user'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { wasteLogListSchema, createWasteLogSchema } from '@/lib/validation/schemas/waste-log'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { calculateConsumptionCost, resolveConsumptionLineSnapshot } from '@/lib/uom/consumption'
import { uomErrorResponse } from '@/lib/uom/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET waste log entries for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, wasteLogListSchema)
      if (!parsed.success) return parsed.response
      const { search, startDate, endDate, page, pageSize } = parsed.data

      // Build where conditions. The tenant filter is explicit here as well as
      // in RLS (T105/WSR-012): a row of another company never enters a result.
      const conditions: ReturnType<typeof eq>[] = [eq(wasteLog.tenantId, session.user.tenantId)]

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(items.name, `%${escaped}%`),
            ilike(wasteLog.reason, `%${escaped}%`),
            ilike(wasteLog.notes, `%${escaped}%`)
          )!
        )
      }

      if (startDate) {
        conditions.push(sql`${wasteLog.recordedAt} >= ${startDate}::timestamp`)
      }

      if (endDate) {
        // Add 1 day to include the full end date
        conditions.push(sql`${wasteLog.recordedAt} < (${endDate}::timestamp + interval '1 day')`)
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count (need to join with items for search)
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(wasteLog)
        .leftJoin(
          items,
          and(eq(wasteLog.itemId, items.id), eq(items.tenantId, session.user.tenantId))
        )
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Get paginated results with relations
      const result = await db.query.wasteLog.findMany({
        where: whereClause,
        with: {
          item: true,
          recordedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: (wasteLog, { desc }) => [desc(wasteLog.recordedAt)],
        limit: Math.min(pageSize, 100),
        offset,
      })

      return NextResponse.json({
        data: result,
        pagination: {
          page,
          pageSize,
          total,
          totalPages,
        }
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/waste-log', error)
    return NextResponse.json({ error: 'Failed to fetch waste log' }, { status: 500 })
  }
}

// POST log waste
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The quota lookup
    // reads the pool outside the transaction, so the refusal opens a short
    // transaction of its own.
    await withTenant(session!, async () => {
      requireCompanyScreen(scopeOf(session!))
    })

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const parsed = await validateBody(request, createWasteLogSchema, { preserveIdentifierFields: ['itemUnitId'] })
      if (!parsed.success) return parsed.response
      const {
        itemId, quantity, unit, reason, notes,
        itemUnitId, conversionFactor, unitVersion, baseQuantity, uomContractVersion,
      } = parsed.data

      const tenantId = session!.user.tenantId

      // Resolve the user ID for the recordedBy field
      const recordedBy = await resolveUserIdRequired(session!)

      // The item is picked by id AND tenant, never by id alone (T105/WSR-012).
      const item = await db.query.items.findFirst({
        where: and(eq(items.id, itemId), eq(items.tenantId, tenantId)),
      })

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      const currency = await getTenantCurrency(db, tenantId)

      // Station 6.1: the snapshot resolves the compatible consumption mapping,
      // the entered label and quantity, and their exact base equivalent. Its
      // refusals are the stable UOM contract, translated in the catch below.
      const snapshot = await resolveConsumptionLineSnapshot(db, tenantId, {
        itemId,
        quantity,
        itemUnitId,
        unit,
        conversionFactor,
        unitVersion,
        baseQuantity,
        uomContractVersion,
      })

      // FR-082: the exact log-only cost is the base equivalent valued at the
      // base-unit cost. FR-083: waste stays log-only — nothing here writes
      // warehouse stock, a stock movement or a ledger posting.
      const costAmount = calculateConsumptionCost(snapshot.baseRatio, item.costPrice || '0', currency).amount

      const [newEntry] = await db.insert(wasteLog).values({
        tenantId,
        itemId,
        quantity: snapshot.quantity,
        unit: snapshot.unitCode,
        reason,
        notes: notes || null,
        costAmount,
        recordedBy,
        itemUnitId: snapshot.itemUnitId,
        conversionFactor: snapshot.conversionFactor,
        baseQuantity: snapshot.baseQuantity,
        baseUnitCode: snapshot.baseUnitCode,
        unitVersion: snapshot.unitVersion,
        quantityIncrement: snapshot.quantityIncrement,
      }).returning()

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'waste-log', 'created', newEntry.id)

      return NextResponse.json(newEntry)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    // Station 6.1: a refusal of the UOM contract (UOM_QTY_INVALID,
    // UOM_FACTOR_MISMATCH, UOM_BASE_QTY_MISMATCH, ...) is a stable 4xx,
    // never a server fault.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    logError('api/waste-log', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to log waste' }, { status: 500 })
  }
}
