import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hasPermission, requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { warehouses, userWarehouses, users } from '@/lib/db/schema'
import { eq, and, ilike, sql, or, asc, desc, inArray } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { warehousesListSchema, createWarehouseSchema } from '@/lib/validation/schemas/stock'
import { getDefaultBranch, hierarchyConflictResponse, lockHierarchy } from '@/lib/branches'
import { warehouseInsert } from '@/lib/branches/inserts'
import { branchFilter, requireBranchAccess, requireCompanyScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { warehouseConflictResponse } from '@/lib/warehouses/unique-conflict'

// GET all warehouses for the tenant (with pagination support)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, warehousesListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, all, userOnly, activeOnly, purpose } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b, OD-7 (option 1): transfer destination pickers need the
      // names and branch ids of active warehouses across every branch, exposing
      // only `{ id, name, branchId }`.
      if (purpose === 'transfer-destination') {
        const destConditions = [
          eq(warehouses.tenantId, session.user.tenantId),
          eq(warehouses.isActive, true),
        ]
        if (search) {
          const escaped = escapeLikePattern(search)
          // OD-7 allows the id, the name and the branch and nothing else, so
          // the search matches the name only. Matching the code as well would
          // tell a scoped person whether a code of another branch exists.
          destConditions.push(ilike(warehouses.name, `%${escaped}%`))
        }
        const rows = await db
          .select({
            id: warehouses.id,
            name: warehouses.name,
            branchId: warehouses.branchId,
          })
          .from(warehouses)
          .where(and(...destConditions))
          .orderBy(desc(warehouses.isDefault), asc(warehouses.name))
          // The answer of this branch is a bare array (the picker reads it as
          // it is), so a truncation marker cannot be added to the body without
          // breaking that reader. The cap is the same 1000 rows the dropdown
          // branch uses; a tenant with more than 1000 active warehouses gets
          // the first 1000 in the order below.
          .limit(1000)

        return NextResponse.json(rows)
      }
      // RLS scopes the rows to the tenant; the filter is written out as well,
      // so a login that bypasses RLS (the owner login of a local database)
      // still lists only this tenant's stock locations.
      const conditions = [eq(warehouses.tenantId, session.user.tenantId)]

      // Station 1.9b: a stock location sits on a branch, so a scoped person
      // only reads the stock locations of their own branches. A company-wide
      // person reads every stock location: the filter is empty for them, so
      // the answer stays exactly the same as before.
      const scoped = branchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) conditions.push(scoped)

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(warehouses.name, `%${escaped}%`),
            ilike(warehouses.code, `%${escaped}%`)
          )!
        )
      }

      if (activeOnly) {
        conditions.push(eq(warehouses.isActive, true))
      }

      // `userOnly`: the warehouses the person works from. A person who
      // manages the inventory (the owner, an admin, or a role granted
      // manageInventory) works from every active warehouse of their scope;
      // anyone else only from the warehouses assigned to them. The filter is
      // part of the query, so the count and the pages agree with it.
      if (userOnly) {
        conditions.push(eq(warehouses.isActive, true))
        // The role is read from the row, not from the token: a person whose
        // role was lowered keeps the old role in their token until it renews.
        const [me] = await db
          .select({ role: users.role, customRoleId: users.customRoleId, isActive: users.isActive })
          .from(users)
          .where(and(eq(users.id, session.user.id), eq(users.tenantId, session.user.tenantId)))
          .limit(1)
        const managesInventory = Boolean(
          me?.isActive && hasPermission(me.role, 'manageInventory', session.user.tenantId, me.customRoleId),
        )
        if (!managesInventory) {
          const assignments = await db.select({ warehouseId: userWarehouses.warehouseId })
            .from(userWarehouses)
            .where(and(
              eq(userWarehouses.userId, session.user.id),
              eq(userWarehouses.isActive, true)
            ))
          const assignedIds = assignments.map(a => a.warehouseId)
          conditions.push(assignedIds.length > 0 ? inArray(warehouses.id, assignedIds) : sql`false`)
        }
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Return all warehouses (for dropdowns)
      if (all) {
        const result = await db.query.warehouses.findMany({
          where: whereClause,
          orderBy: (warehouses, { desc, asc }) => [desc(warehouses.isDefault), asc(warehouses.name)],
          limit: 1000,
        })

        return NextResponse.json(result)
      }

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(warehouses)
        .where(whereClause)

      const total = Number(count)

      // Get paginated results
      const result = await db.query.warehouses.findMany({
        where: whereClause,
        orderBy: (warehouses, { desc, asc }) => [desc(warehouses.isDefault), asc(warehouses.name)],
        limit: pageSize,
        offset: (page - 1) * pageSize,
      })

      const totalPages = Math.ceil(total / pageSize)

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/warehouses', error)
    return NextResponse.json({ error: 'Failed to fetch warehouses' }, { status: 500 })
  }
}

// POST create new warehouse
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const parsed = await validateBody(request, createWarehouseSchema)
      if (!parsed.success) return parsed.response
      const { name, code, address, phone, email, isDefault } = parsed.data

      // The hierarchy lock comes first: the default branch is read under it.
      await lockHierarchy(db, session!.user.tenantId)

      // A new stock location joins the default branch of the tenant. Without
      // an active default branch there is nothing to link it to, so the write
      // is refused instead of leaving a NULL link behind.
      const defaultBranch = await getDefaultBranch(db, session!.user.tenantId)
      if (!defaultBranch || !defaultBranch.isActive) {
        return hierarchyConflictResponse(
          'HIERARCHY_NOT_READY',
          'This company has no active default branch yet. Create one in Settings first.'
        )
      }

      // Station 1.9, K6: creating a resource in a branch stays company scope
      // (section 4 of the spec), so a scoped person may not create a stock
      // location, not even in a branch of their own scope.
      requireCompanyScope(scopeOf(session!))

      // Check for duplicate warehouse code within tenant. The comparison is the
      // one of uq_warehouses_tenant_code_lower: equal ignoring case, with no
      // wildcard (ILIKE would read % and _ in a code as patterns).
      const existingWarehouse = await db.query.warehouses.findFirst({
        where: and(
          sql`lower(${warehouses.code}) = lower(${code})`,
          eq(warehouses.tenantId, session!.user.tenantId),
        ),
      })
      if (existingWarehouse) {
        return NextResponse.json({ error: 'A warehouse with this code already exists' }, { status: 400 })
      }

      // If this warehouse is being set as default, unset the current default
      if (isDefault) {
        // Station 1.9, K6: the default stock location of the default branch is
        // unset here, so that branch has to be inside the scope of the person.
        requireBranchAccess(scopeOf(session!), defaultBranch.id)

        await db.update(warehouses)
          .set({ isDefault: false })
          .where(and(eq(warehouses.isDefault, true), eq(warehouses.tenantId, session!.user.tenantId)))
      }

      // Station 1.9, K6: the stock location lands in the default branch, so
      // that branch has to be inside the scope of the person.
      requireBranchAccess(scopeOf(session!), defaultBranch.id)

      const [newWarehouse] = await db.insert(warehouses).values(warehouseInsert({
        tenantId: session!.user.tenantId,
        name,
        code: code.toUpperCase(),
        branchId: defaultBranch.id,
        address,
        phone,
        email,
        isDefault: isDefault || false,
        isActive: true,
      })).returning()

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'warehouse', 'created', newWarehouse.id, { branchIds: [newWarehouse.branchId] })

      return NextResponse.json(newWarehouse)
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const conflict = warehouseConflictResponse(error)
    if (conflict) return conflict

    logError('api/warehouses', error)
    return NextResponse.json({ error: 'Failed to create warehouse' }, { status: 500 })
  }
}
