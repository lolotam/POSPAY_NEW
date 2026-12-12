import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { branches, files, insuranceEstimates, posProfiles, warehouses } from '@/lib/db/schema'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchAssignmentsSchema } from '@/lib/validation/schemas/branches'
import { branchFilter, requireBranchAccess, requireCompanyScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import {
  assertAssignmentAgreement,
  assertBranchActive,
  assertNoOpenShift,
  assertResourcesMovable,
  getBranch,
  hierarchyErrorResponse,
  lockHierarchy,
} from '@/lib/branches'

// GET the stock locations and registers of the tenant with their branch
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      const branch = await getBranch(db, tenantId, id)
      if (!branch) {
        return NextResponse.json({ error: 'Branch not found' }, { status: 404 })
      }

      // Station 1.9b (F): the branch of the request has to be inside the
      // scope of the person (the branch parameter is a branch of the
      // company), and the stock locations and the registers of the other
      // branches are absent from the answer.
      const scope = scopeOf(session)
      requireBranchAccess(scope, id.toLowerCase())

      const warehouseRows = await db
        .select({
          id: warehouses.id,
          name: warehouses.name,
          code: warehouses.code,
          branchId: warehouses.branchId,
          isActive: warehouses.isActive,
        })
        .from(warehouses)
        .where(and(
          eq(warehouses.tenantId, tenantId),
          branchFilter(scope, warehouses.branchId),
        ))
        .orderBy(asc(warehouses.name), asc(warehouses.id))

      const profileRows = await db
        .select({
          id: posProfiles.id,
          name: posProfiles.name,
          code: posProfiles.code,
          branchId: posProfiles.branchId,
          warehouseId: posProfiles.warehouseId,
          status: posProfiles.status,
        })
        .from(posProfiles)
        .where(and(
          eq(posProfiles.tenantId, tenantId),
          branchFilter(scope, posProfiles.branchId),
        ))
        .orderBy(asc(posProfiles.name), asc(posProfiles.id))

      const branchNames = new Map<string, string>()
      const branchIds = [
        ...warehouseRows.map((row) => row.branchId),
        ...profileRows.map((row) => row.branchId),
      ].filter((branchId): branchId is string => Boolean(branchId))
      const uniqueBranchIds = [...new Set(branchIds)]
      if (uniqueBranchIds.length > 0) {
        const branchRows = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(and(eq(branches.tenantId, tenantId), inArray(branches.id, uniqueBranchIds)))
        for (const row of branchRows) branchNames.set(row.id, row.name)
      }

      return NextResponse.json({
        branch: {
          id: branch.id,
          name: branch.name,
          nameAr: branch.nameAr,
          code: branch.code,
          activityId: branch.activityId,
          isDefault: branch.isDefault,
          isActive: branch.isActive,
        },
        warehouses: warehouseRows.map((row) => ({
          id: row.id,
          label: row.name,
          code: row.code,
          branchId: row.branchId,
          branchName: row.branchId ? (branchNames.get(row.branchId) ?? null) : null,
          isActive: row.isActive,
        })),
        posProfiles: profileRows.map((row) => ({
          id: row.id,
          label: row.name,
          code: row.code,
          branchId: row.branchId,
          branchName: row.branchId ? (branchNames.get(row.branchId) ?? null) : null,
          warehouseId: row.warehouseId,
          status: row.status,
          isActive: row.status === 'active',
        })),
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/branches/[id]/assignments', error)
    return NextResponse.json({ error: 'Failed to fetch assignments' }, { status: 500 })
  }
}

// PATCH move stock locations and registers to this branch
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const tenantId = session.user.tenantId

    let outcome:
      | { kind: 'invalid'; response: NextResponse }
      | { kind: 'notFound' }
      | {
          kind: 'moved'
          branchId: string
          warehouseIds: string[]
          posProfileIds: string[]
          movedWarehouseIds: string[]
          movedPosProfileIds: string[]
        }

    try {
      outcome = await withTenantTransaction(session, async (db) => {
        // Station 1.9b: a screen with no branch dimension is a company screen:
        // a scoped person is refused before any read (B7, OD-3).
        requireCompanyScreen(scopeOf(session))

        const paramsParsed = validateParams(await params, idParamSchema)
        if (!paramsParsed.success) return { kind: 'invalid' as const, response: paramsParsed.response }
        // The branch id is lowercased, so a link written in upper case names the
        // same branch as the one written in lower case.
        const branchId = paramsParsed.data.id.toLowerCase()

        const parsed = await validateBody(request, branchAssignmentsSchema)
        if (!parsed.success) return { kind: 'invalid' as const, response: parsed.response }
        const warehouseIds = parsed.data.warehouseIds ?? []
        const posProfileIds = parsed.data.posProfileIds ?? []

        // The lock is taken before anything mutable is read.
        await lockHierarchy(db, tenantId)

        const branch = await getBranch(db, tenantId, branchId)
        if (!branch) return { kind: 'notFound' as const }

        // The whole selection is verified before a single row is moved. A
        // foreign id is a 404, and only a selection that belongs to the
        // tenant is checked against the destination branch.
        const foundWarehouses = warehouseIds.length
          ? await db
              .select({ id: warehouses.id, branchId: warehouses.branchId })
              .from(warehouses)
              .where(
                and(
                  eq(warehouses.tenantId, tenantId),
                  inArray(warehouses.id, warehouseIds)
                )
              )
          : []
        if (foundWarehouses.length !== warehouseIds.length) {
          return { kind: 'notFound' as const }
        }

        const foundProfiles = posProfileIds.length
          ? await db
              .select({ id: posProfiles.id, branchId: posProfiles.branchId })
              .from(posProfiles)
              .where(
                and(
                  eq(posProfiles.tenantId, tenantId),
                  inArray(posProfiles.id, posProfileIds)
                )
              )
          : []
        if (foundProfiles.length !== posProfileIds.length) {
          return { kind: 'notFound' as const }
        }

        // The destination has to be active.
        assertBranchActive(branch)

        const movedWarehouseIds = foundWarehouses
          .filter((row) => row.branchId !== branchId)
          .map((row) => row.id)
        const movedPosProfileIds = foundProfiles
          .filter((row) => row.branchId !== branchId)
          .map((row) => row.id)

        // A register with an open shift stays where it is.
        await assertNoOpenShift(db, tenantId, movedPosProfileIds)

        // K2: a register or a stock location that already carries operations
        // cannot be moved before the branch history exists.
        await assertResourcesMovable(db, tenantId, {
          warehouseIds: movedWarehouseIds,
          posProfileIds: movedPosProfileIds,
        })

        // A register and its stock location must not end up on different
        // branches.
        await assertAssignmentAgreement(db, tenantId, branchId, {
          warehouseIds: movedWarehouseIds,
          posProfileIds: movedPosProfileIds,
        })

        // Station 1.9, K6: moving a stock location or a register to another
        // branch stays company scope (section 4 of the spec), and the branch
        // the resources move to has to be inside the scope of the person.
        requireCompanyScope(scopeOf(session))
        requireBranchAccess(scopeOf(session), branchId)

        if (movedWarehouseIds.length > 0) {
          await db
            .update(warehouses)
            .set({ branchId: branchId, updatedAt: new Date() })
            .where(
              and(
                eq(warehouses.tenantId, tenantId),
                inArray(warehouses.id, movedWarehouseIds)
              )
            )

          // Station 1.9c.iv (review round 1, finding 3): the attachments of
          // the estimates of a stock location that moves follow it, in the
          // same transaction as the move, so the stamp of the row never names
          // the branch the estimate left.
          //
          // The access check does not depend on this stamp: the resolver reads
          // the branch of an estimate from its current stock location
          // (PARENT_RESOLVED_ATTACHMENT_TYPES), so an upload or a link that
          // raced with the move and stamped the old branch cannot widen the
          // access of anybody. The re-stamp keeps the stamp true for every
          // other reader.
          //
          // Station 1.9c.iv (review round 2, finding 3): only the rows that
          // were UPLOADED on the estimate follow the move. A linked row keeps
          // the branch of its source and is read from its own stamp: the
          // people of the branch the estimate arrives in may not read a
          // document of the branch the source stayed in.
          //
          // Station 1.9c.iv (review round 3, finding 2): the mark of a link is
          // durable — it carries no foreign key — so a source that was deleted
          // since never turns its link into a row that follows the estimate.
          // The scope written on the row is read as a mark too, so a link
          // whose source had no branch is never re-stamped either.
          await db
            .update(files)
            .set({ branchId: branchId, updatedAt: new Date() })
            .where(
              and(
                eq(files.tenantId, tenantId),
                eq(files.attachedToType, 'estimate'),
                isNull(files.linkedFromFileId),
                isNull(files.linkSourceBranchId),
                inArray(
                  files.attachedToId,
                  db
                    .select({ id: insuranceEstimates.id })
                    .from(insuranceEstimates)
                    .where(
                      and(
                        eq(insuranceEstimates.tenantId, tenantId),
                        inArray(insuranceEstimates.warehouseId, movedWarehouseIds)
                      )
                    )
                )
              )
            )
        }
        if (movedPosProfileIds.length > 0) {
          await db
            .update(posProfiles)
            .set({ branchId: branchId, updatedAt: new Date() })
            .where(
              and(
                eq(posProfiles.tenantId, tenantId),
                inArray(posProfiles.id, movedPosProfileIds)
              )
            )
        }

        return {
          kind: 'moved' as const,
          branchId,
          warehouseIds,
          posProfileIds,
          movedWarehouseIds,
          movedPosProfileIds,
        }
      })
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return conflict
      throw error
    }

    if (outcome.kind === 'invalid') {
      return outcome.response
    }

    if (outcome.kind === 'notFound') {
      return NextResponse.json({ error: 'Branch or selection not found' }, { status: 404 })
    }

    for (const warehouseId of outcome.movedWarehouseIds) {
      logAndBroadcast(tenantId, 'warehouse', 'updated', warehouseId, { branchIds: [outcome.branchId] })
    }
    for (const profileId of outcome.movedPosProfileIds) {
      logAndBroadcast(tenantId, 'pos-profile', 'updated', profileId, { branchIds: [outcome.branchId] })
    }

    return NextResponse.json({
      branchId: outcome.branchId,
      warehouseIds: outcome.warehouseIds,
      posProfileIds: outcome.posProfileIds,
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/branches/[id]/assignments', error)
    return NextResponse.json({ error: 'Failed to move assignments' }, { status: 500 })
  }
}
