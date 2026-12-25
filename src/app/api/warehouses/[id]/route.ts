import { posOfflineDevices, posOfflineActions } from '@/lib/db/schema'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { warehouses, warehouseStock, userWarehouses, posProfiles, posProfileUsers, posProfileItemGroups, stockTransfers, workOrders, posOpeningEntries, tenants } from '@/lib/db/schema'
import { eq, and, inArray, ne, or, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateWarehouseSchema } from '@/lib/validation/schemas/stock'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertWarehouseBranchAgreement, hierarchyErrorResponse, lockHierarchy } from '@/lib/branches'
import { assertRowFoundInScope, requireCompanyScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { warehouseConflictResponse } from '@/lib/warehouses/unique-conflict'

// GET single warehouse with summary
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
      const warehouse = await db.query.warehouses.findFirst({
        where: and(eq(warehouses.id, id), eq(warehouses.tenantId, session!.user.tenantId)),
      })

      if (!warehouse) {
        return NextResponse.json({ error: 'Warehouse not found' }, { status: 404 })
      }

      // Station 1.9b: a stock location sits on a branch, so the stock location
      // of another branch does not exist for a scoped person: the answer is the
      // answer of a stock location that does not exist.
      const visible = visibleRow(scopeOf(session), warehouse)
      if (!visible) {
        return NextResponse.json({ error: 'Warehouse not found' }, { status: 404 })
      }

      // Get stock count for this warehouse (RLS scopes the query)
      const [{ stockCount }] = await db
        .select({ stockCount: sql<number>`count(*)` })
        .from(warehouseStock)
        .where(eq(warehouseStock.warehouseId, id))

      // Get user count for this warehouse (RLS scopes the query)
      const [{ userCount }] = await db
        .select({ userCount: sql<number>`count(*)` })
        .from(userWarehouses)
        .where(and(
          eq(userWarehouses.warehouseId, id),
          eq(userWarehouses.isActive, true)
        ))

      return NextResponse.json({
        ...warehouse,
        _summary: {
          stockItems: Number(stockCount),
          assignedUsers: Number(userCount),
        }
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/warehouses/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch warehouse' }, { status: 500 })
  }
}

// PUT update warehouse
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateWarehouseSchema)
    if (!parsed.success) return parsed.response
    const { name, code, address, phone, email, isDefault, isActive, expectedUpdatedAt } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // The hierarchy lock comes first: the branch of the stock location and
      // of its registers are read under it.
      await lockHierarchy(db, session!.user.tenantId)

      // Verify warehouse exists (RLS scopes the query)
      const existing = await db.query.warehouses.findFirst({
        where: and(eq(warehouses.id, id), eq(warehouses.tenantId, session!.user.tenantId)),
      })

      // Station 1.9b, B27: fail when the row is missing or out of scope.
      assertRowFoundInScope(scopeOf(session!), existing)

      // Station 1.9b, backlog 7: the default stock location is a company-wide
      // flag. Setting it resets the default of every other stock location of
      // the company, so it stays a company-wide action even when the stock
      // location itself sits on a branch of the person.
      if (isDefault !== undefined && isDefault !== existing.isDefault) {
        requireCompanyScope(scopeOf(session!))
      }

      // Check for concurrent modification
      if (expectedUpdatedAt) {
        const clientTime = new Date(expectedUpdatedAt).getTime()
        const serverTime = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0
        if (serverTime > clientTime) {
          return NextResponse.json({
            error: 'This warehouse was modified by another user. Please refresh and try again.',
            code: 'CONFLICT'
          }, { status: 409 })
        }
      }

      // Check for duplicate warehouse code (excluding current): equal ignoring
      // case, as uq_warehouses_tenant_code_lower compares, with no wildcard.
      const existingCode = await db.query.warehouses.findFirst({
        where: and(
          sql`lower(${warehouses.code}) = lower(${code.trim()})`,
          eq(warehouses.tenantId, session!.user.tenantId),
          ne(warehouses.id, id)
        ),
      })
      if (existingCode) {
        return NextResponse.json({ error: 'A warehouse with this code already exists' }, { status: 400 })
      }

      // The registers of this stock location have to stay on its branch.
      try {
        await assertWarehouseBranchAgreement(db, session!.user.tenantId, id)
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return conflict
        throw error
      }

      // If setting as default, check if it can be unset as default
      if (isDefault === false && existing.isDefault) {
        // Don't allow unsetting the only default warehouse (RLS scopes)
        const defaultCount = await db
          .select({ count: sql<number>`count(*)` })
          .from(warehouses)
          .where(and(eq(warehouses.isDefault, true), eq(warehouses.tenantId, session!.user.tenantId)))

        if (Number(defaultCount[0].count) === 1) {
          return NextResponse.json({
            error: 'Cannot unset the default warehouse. Set another warehouse as default first.'
          }, { status: 400 })
        }
      }

      // If this warehouse is being set as default, unset the current default (RLS scopes)
      if (isDefault === true && !existing.isDefault) {
        await db.update(warehouses)
          .set({ isDefault: false })
          .where(and(eq(warehouses.isDefault, true), eq(warehouses.tenantId, session!.user.tenantId)))
      }

      // If deactivating, check if warehouse is in use (RLS scopes)
      if (isActive === false && existing.isActive) {
        // Check for pending transfers
        const pendingTransfers = await db.query.stockTransfers.findFirst({
          where: and(
            or(
              eq(stockTransfers.fromWarehouseId, id),
              eq(stockTransfers.toWarehouseId, id)
            ),
            sql`status NOT IN ('completed', 'cancelled')`
          ),
        })

        if (pendingTransfers) {
          return NextResponse.json({
            error: 'Cannot deactivate warehouse with pending stock transfers'
          }, { status: 400 })
        }

        // Issue #69: Check for open work orders using this warehouse
        const openWorkOrders = await db.query.workOrders.findFirst({
          where: and(
            eq(workOrders.warehouseId, id),
            sql`${workOrders.status} NOT IN ('completed', 'invoiced', 'cancelled')`
          ),
        })
        if (openWorkOrders) {
          return NextResponse.json({
            error: 'Cannot deactivate warehouse with open work orders'
          }, { status: 400 })
        }

        // Issue #69: Check for open POS sessions using this warehouse
        const openPOS = await db.query.posOpeningEntries.findFirst({
          where: and(
            eq(posOpeningEntries.warehouseId, id),
            eq(posOpeningEntries.status, 'open')
          ),
        })
        if (openPOS) {
          return NextResponse.json({
            error: 'Cannot deactivate warehouse with open POS sessions'
          }, { status: 400 })
        }
      }

      const [updated] = await db.update(warehouses)
        .set({
          name: name.trim(),
          code: code.trim().toUpperCase(),
          address,
          phone,
          email,
          isDefault: isDefault ?? existing.isDefault,
          isActive: isActive ?? existing.isActive,
          updatedAt: new Date(),
        })
        .where(and(eq(warehouses.id, id), eq(warehouses.tenantId, session!.user.tenantId)))
        .returning()

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'warehouse', 'updated', id, { branchIds: [existing.branchId] })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const conflict = warehouseConflictResponse(error)
    if (conflict) return conflict

    logError('api/warehouses/[id]', error)
    return NextResponse.json({ error: 'Failed to update warehouse' }, { status: 500 })
  }
}

// DELETE warehouse
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Verify warehouse exists (RLS scopes the query)
      const existing = await db.query.warehouses.findFirst({
        where: and(eq(warehouses.id, id), eq(warehouses.tenantId, session!.user.tenantId)),
      })

      // Station 1.9b, B27: fail when the row is missing or out of scope.
      assertRowFoundInScope(scopeOf(session!), existing)

      // Station 0189: lock tenants FOR KEY SHARE before warehouses,
      // pos_profiles, and tenant_usage (slot 12), matching company deletion
      // (tenants FOR UPDATE -> child tables -> tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, session!.user.tenantId))
        .for('key share')
        .limit(1)

      // Serialize with enrollment before checking both active and retired registrations.
      const registerTenant = session!.user.tenantId
      await db.select({ id: warehouses.id }).from(warehouses).where(and(
        eq(warehouses.tenantId, registerTenant), eq(warehouses.id, id),
      )).for('update')
      await db.select({ id: posProfiles.id }).from(posProfiles).where(and(
        eq(posProfiles.tenantId, registerTenant), eq(posProfiles.warehouseId, id),
      )).orderBy(posProfiles.id).for('update')
      const [device] = await db.select({ id: posOfflineDevices.id }).from(posOfflineDevices)
        .innerJoin(posProfiles, and(eq(posProfiles.id, posOfflineDevices.posProfileId), eq(posProfiles.tenantId, registerTenant)))
        .where(and(eq(posOfflineDevices.tenantId, registerTenant), eq(posProfiles.warehouseId, id))).limit(1)
      const [history] = await db.select({ id: posOfflineActions.id }).from(posOfflineActions)
        .where(and(eq(posOfflineActions.tenantId, registerTenant), eq(posOfflineActions.warehouseId, id))).limit(1)
      if (device || history) return NextResponse.json({ error: 'REGISTER_HISTORY_EXISTS' }, { status: 409 })

      // Cannot delete default warehouse
      if (existing.isDefault) {
        return NextResponse.json({
          error: 'Cannot delete the default warehouse. Set another warehouse as default first.'
        }, { status: 400 })
      }

      // Check for stock in warehouse (RLS scopes the query)
      const hasStock = await db.query.warehouseStock.findFirst({
        where: and(
          eq(warehouseStock.warehouseId, id),
          sql`current_stock > 0`
        ),
      })

      if (hasStock) {
        return NextResponse.json({
          error: 'Cannot delete warehouse with stock. Transfer or adjust stock first.'
        }, { status: 400 })
      }

      // Check for pending transfers (RLS scopes the query)
      const pendingTransfers = await db.query.stockTransfers.findFirst({
        where: and(
          or(
            eq(stockTransfers.fromWarehouseId, id),
            eq(stockTransfers.toWarehouseId, id)
          ),
          sql`status NOT IN ('completed', 'cancelled')`
        ),
      })

      if (pendingTransfers) {
        return NextResponse.json({
          error: 'Cannot delete warehouse with pending stock transfers'
        }, { status: 400 })
      }

      // Delete related records first (in order) - RLS scopes all queries
      // 1. Delete POS profiles (the registers of this stock location sit on
      //    its branch, which was checked above)
      // Station 0189: follow pos_profiles (FOR UPDATE, ordered by id) ->
      // pos_profile_users (FOR UPDATE, ordered by id) ->
      // pos_profile_item_groups (FOR UPDATE, ordered by id) -> user_warehouses
      // (FOR UPDATE, ordered by id) -> warehouse_stock (FOR UPDATE, ordered by
      // item_id, id) -> tenant_usage (slot 12) -> the registers of this stock
      // location, matching DELETE /api/pos-profiles/[id]/users,
      // DELETE /api/pos-profiles/[id]/item-groups, and
      // DELETE /api/pos-profiles/[id].
      const lockedProfiles = await db.select({ id: posProfiles.id }).from(posProfiles)
        .where(and(
          eq(posProfiles.warehouseId, id),
          eq(posProfiles.tenantId, session!.user.tenantId),
        ))
        .orderBy(posProfiles.id)
        .for('update')
      if (lockedProfiles.length > 0) {
        const profileIds = lockedProfiles.map((profile) => profile.id)
        await db.select({ id: posProfileUsers.id }).from(posProfileUsers)
          .where(and(
            eq(posProfileUsers.tenantId, session!.user.tenantId),
            inArray(posProfileUsers.posProfileId, profileIds),
          ))
          .orderBy(posProfileUsers.id)
          .for('update')
        await db.select({ id: posProfileItemGroups.id }).from(posProfileItemGroups)
          .where(and(
            eq(posProfileItemGroups.tenantId, session!.user.tenantId),
            inArray(posProfileItemGroups.posProfileId, profileIds),
          ))
          .orderBy(posProfileItemGroups.id)
          .for('update')
      }
      await db.select({ id: userWarehouses.id }).from(userWarehouses)
        .where(and(
          eq(userWarehouses.tenantId, session!.user.tenantId),
          eq(userWarehouses.warehouseId, id),
        ))
        .orderBy(userWarehouses.id)
        .for('update')
      const lockedStock = await db.select({ id: warehouseStock.id, currentStock: warehouseStock.currentStock }).from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, session!.user.tenantId),
          eq(warehouseStock.warehouseId, id),
        ))
        .orderBy(warehouseStock.itemId, warehouseStock.id)
        .for('update')
      if (lockedStock.some((row) => Number(row.currentStock) > 0)) {
        return NextResponse.json({
          error: 'Cannot delete warehouse with stock. Transfer or adjust stock first.'
        }, { status: 400 })
      }
      await lockTenantUsageForGL(db, session!.user.tenantId)
      await db.delete(posProfiles).where(and(
        eq(posProfiles.warehouseId, id),
        eq(posProfiles.tenantId, session!.user.tenantId),
      ))

      // 2. Delete user-warehouse assignments
      await db.delete(userWarehouses).where(eq(userWarehouses.warehouseId, id))

      // 3. Delete empty warehouse stock records
      await db.delete(warehouseStock).where(eq(warehouseStock.warehouseId, id))

      // 4. Delete the warehouse
      const [deleted] = await db.delete(warehouses)
        .where(and(eq(warehouses.id, id), eq(warehouses.tenantId, session!.user.tenantId)))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Warehouse not found' }, { status: 404 })
      }

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'warehouse', 'deleted', id, { branchIds: [existing.branchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/warehouses/[id]', error)
    return NextResponse.json({ error: 'Failed to delete warehouse' }, { status: 500 })
  }
}
