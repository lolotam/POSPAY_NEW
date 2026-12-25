import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { users, userWarehouses, warehouses, posProfileUsers, posProfiles } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateUserWarehousesSchema } from '@/lib/validation/schemas/users'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'

// GET user's warehouse assignments
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // QA-008: the assignments of a person are a staff read, exactly like the
    // write below: the stock locations and the registers of a colleague are
    // not for every signed-in user of the company.
    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: userId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify user exists (RLS scopes to tenant)
      const user = await db.query.users.findFirst({
        where: eq(users.id, userId),
      })

      if (!user) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      const scope = scopeOf(session)

      // Station 1.9b, B13: the stock locations of a person reach a branch
      // through the warehouse, so a scoped person only reads the assignments
      // of the stock locations of their own branches. A company-wide person
      // reads every assignment: the filter is empty for them, so the answer
      // stays exactly the same as before.
      const scopedWarehouses = warehouseBranchFilter(scope, warehouses.branchId)
      const inScopeWarehouseIds = scopedWarehouses
        ? (await db
            .select({ id: warehouses.id })
            .from(warehouses)
            .where(scopedWarehouses)
          ).map((w) => w.id)
        : null

      // Get user's warehouse assignments (RLS scopes)
      const assignments = await db.query.userWarehouses.findMany({
        where: inScopeWarehouseIds
          ? and(
              eq(userWarehouses.userId, userId),
              inArray(userWarehouses.warehouseId, inScopeWarehouseIds)
            )
          : eq(userWarehouses.userId, userId),
        with: {
          warehouse: true,
        },
      })

      // Get user's POS profile assignments (via posProfileUsers). A register
      // sits on a branch of its own, so a scoped person only reads the
      // registers of their own branches.
      const scopedProfiles = branchFilter(scope, posProfiles.branchId)
      const inScopeProfileIds = scopedProfiles
        ? (await db
            .select({ id: posProfiles.id })
            .from(posProfiles)
            .where(scopedProfiles)
          ).map((profile) => profile.id)
        : null

      const posProfileAssignments = await db.query.posProfileUsers.findMany({
        where: inScopeProfileIds
          ? and(
              eq(posProfileUsers.userId, userId),
              inArray(posProfileUsers.posProfileId, inScopeProfileIds)
            )
          : eq(posProfileUsers.userId, userId),
        with: {
          posProfile: {
            with: {
              warehouse: true,
            },
          },
        },
      })

      return NextResponse.json({
        assignments,
        posProfileAssignments,
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/users/[id]/warehouses', error)
    return NextResponse.json({ error: 'Failed to fetch user warehouse assignments' }, { status: 500 })
  }
}

// PUT update user's warehouse assignments
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: userId } = paramsParsed.data
    const parsed = await validateBody(request, updateUserWarehousesSchema)
    if (!parsed.success) return parsed.response
    const { warehouseIds } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Verify user exists (RLS scopes to tenant)
      const user = await db.query.users.findFirst({
        where: eq(users.id, userId),
      })

      if (!user) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      // Verify all warehouses exist (RLS scopes to tenant)
      if (warehouseIds.length > 0) {
        const validWarehouses = await db.query.warehouses.findMany({
          where: inArray(warehouses.id, warehouseIds),
          columns: { id: true, branchId: true },
        })

        if (validWarehouses.length !== warehouseIds.length) {
          return NextResponse.json({ error: 'One or more warehouses not found' }, { status: 400 })
        }

        // Station 1.9b: the assignments reach a branch through the warehouse,
        // so a scoped person may only assign the stock locations of their own
        // branches. The check runs before the first write of this handler.
        for (const warehouse of validWarehouses) {
          requireBranchAccess(scopeOf(session!), warehouse.branchId)
        }
      }

      const scope = scopeOf(session!)

      // Get current assignments (RLS scopes). A scoped person only sees the
      // assignments of the stock locations of their own branches, so it never
      // removes an assignment of another branch.
      const scopedWarehouses = warehouseBranchFilter(scope, warehouses.branchId)
      const inScopeWarehouseIds = scopedWarehouses
        ? (await db
            .select({ id: warehouses.id })
            .from(warehouses)
            .where(scopedWarehouses)
          ).map((w) => w.id)
        : null

      const currentAssignments = await db.query.userWarehouses.findMany({
        where: inScopeWarehouseIds
          ? and(
              eq(userWarehouses.userId, userId),
              inArray(userWarehouses.warehouseId, inScopeWarehouseIds)
            )
          : eq(userWarehouses.userId, userId),
      })

      const currentWarehouseIds = currentAssignments.map(a => a.warehouseId)

      // Determine which to add and which to remove
      const toAdd = warehouseIds.filter((id: string) => !currentWarehouseIds.includes(id))
      const toRemove = currentWarehouseIds.filter(id => !warehouseIds.includes(id))

      const affectedWarehouseIds = [...new Set([...toAdd, ...toRemove].map((wid: string) => wid.toLowerCase()))]
      if (affectedWarehouseIds.length > 0) {
        // Station 0189: lock warehouses ordered by id FOR KEY SHARE before
        // user_warehouses so parent-then-child order matches DELETE /api/warehouses/[id].
        const lockedWarehouses = await db
          .select({ id: warehouses.id })
          .from(warehouses)
          .where(and(
            eq(warehouses.tenantId, session!.user.tenantId),
            inArray(warehouses.id, affectedWarehouseIds),
          ))
          .orderBy(warehouses.id)
          .for('key share')
        const lockedWarehouseIds = new Set(lockedWarehouses.map((w) => w.id.toLowerCase()))
        if (toAdd.some((wid: string) => !lockedWarehouseIds.has(wid.toLowerCase()))) {
          return NextResponse.json({ error: 'One or more warehouses not found' }, { status: 400 })
        }
      }

      // Remove old assignments
      if (toRemove.length > 0) {
        // Station 0189: lock user_warehouses ordered by id before removal so
        // row-lock order matches DELETE /api/warehouses/[id] even when multiple
        // rows exist for the same (user_id, warehouse_id) pair.
        await db
          .select({ id: userWarehouses.id })
          .from(userWarehouses)
          .where(and(
            eq(userWarehouses.tenantId, session!.user.tenantId),
            eq(userWarehouses.userId, userId),
            inArray(userWarehouses.warehouseId, toRemove),
          ))
          .orderBy(userWarehouses.id)
          .for('update')

        await db.delete(userWarehouses)
          .where(and(
            eq(userWarehouses.tenantId, session!.user.tenantId),
            eq(userWarehouses.userId, userId),
            inArray(userWarehouses.warehouseId, toRemove),
          ))
      }

      // Add new assignments
      for (const warehouseId of toAdd) {
        await db.insert(userWarehouses).values({
          tenantId: session!.user.tenantId,
          userId,
          warehouseId,
          isActive: true,
        })
      }

      // Get updated assignments.
      //
      // Station 1.9b, review round 2 (finding 4): the answer carries the whole
      // warehouse record of every assignment, so it is read with the same
      // filter as the GET and as the writes above. Without it the response of
      // a scoped manager named the warehouses of the branches outside their
      // scope.
      const updatedAssignments = await db.query.userWarehouses.findMany({
        where: inScopeWarehouseIds
          ? and(
              eq(userWarehouses.userId, userId),
              inArray(userWarehouses.warehouseId, inScopeWarehouseIds)
            )
          : eq(userWarehouses.userId, userId),
        with: {
          warehouse: true,
        },
      })

      logAndBroadcast(session!.user.tenantId, 'user', 'updated', userId)

      return NextResponse.json({
        assignments: updatedAssignments,
        added: toAdd.length,
        removed: toRemove.length,
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/users/[id]/warehouses', error)
    return NextResponse.json({ error: 'Failed to update user warehouse assignments' }, { status: 500 })
  }
}
