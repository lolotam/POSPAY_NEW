import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { posProfiles, posProfileItemGroups, categories } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation'
import { posProfileItemGroupsSchema, posProfileAddCategorySchema } from '@/lib/validation/schemas/pos'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET item groups (categories) for a POS profile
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

    return await withTenant(session, async (db) => {
      // The stamped parent is loaded first (station 1.9b, P).
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // A register of another branch is invisible to a scoped person, so it
      // is answered like a register that does not exist: the same body as a
      // missing id.
      const visible = visibleRow(scopeOf(session), profile)
      if (!visible) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      const itemGroups = await db.query.posProfileItemGroups.findMany({
        where: and(
          eq(posProfileItemGroups.posProfileId, id),
          eq(posProfileItemGroups.tenantId, session.user.tenantId),
        ),
        with: {
          category: true,
        },
      })

      return NextResponse.json(itemGroups)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/item-groups', error)
    return NextResponse.json({ error: 'Failed to fetch item groups' }, { status: 500 })
  }
}

// POST - Replace all item groups for a POS profile
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, posProfileItemGroupsSchema)
    if (!parsed.success) return parsed.response
    const { categoryIds } = parsed.data

    return await withTenant(session, async (db) => {
      // The stamped parent is loaded first (station 1.9b, P).
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // The write of a child row needs the register itself to be inside the
      // scope of the person (station 1.9b, P): the register is not hidden by
      // a branch RLS, so the refusal is a 403.
      assertRowFoundInScope(scopeOf(session), profile)

      // Verify categories exist
      if (categoryIds.length > 0) {
        const validCategories = await db.query.categories.findMany({
          where: and(
            inArray(categories.id, categoryIds),
            eq(categories.tenantId, session.user.tenantId),
          ),
        })
        if (validCategories.length !== categoryIds.length) {
          return NextResponse.json({ error: 'One or more categories not found' }, { status: 400 })
        }
      }

      // withTenant already wraps in a transaction — no nested db.transaction() which resets SET LOCAL RLS context.
      // Station 0189: lock pos_profiles FOR NO KEY UPDATE before pos_profile_item_groups
      // so concurrent PUT/DELETE /api/pos-profiles/[id] and DELETE /api/warehouses/[id]
      // serialize on the profile before touching unique keys or tenant_usage.
      const [lockedProfile] = await db
        .select({ id: posProfiles.id })
        .from(posProfiles)
        .where(and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ))
        .for('no key update')
        .limit(1)
      if (!lockedProfile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Station 0189: lock pos_profile_item_groups ordered by id before removal
      // so multi-row replacement matches PUT/DELETE /api/pos-profiles/[id] and
      // DELETE /api/warehouses/[id].
      await db
        .select({ id: posProfileItemGroups.id })
        .from(posProfileItemGroups)
        .where(and(
          eq(posProfileItemGroups.posProfileId, id),
          eq(posProfileItemGroups.tenantId, session.user.tenantId),
        ))
        .orderBy(posProfileItemGroups.id)
        .for('update')

      await db.delete(posProfileItemGroups)
        .where(and(
          eq(posProfileItemGroups.posProfileId, id),
          eq(posProfileItemGroups.tenantId, session.user.tenantId),
        ))

      if (categoryIds.length > 0) {
        const catValues = categoryIds.map((categoryId) => ({
          tenantId: session.user.tenantId,
          posProfileId: id,
          categoryId,
        }))
        await db.insert(posProfileItemGroups).values(catValues)
      }

      // Fetch updated
      const updated = await db.query.posProfileItemGroups.findMany({
        where: and(
          eq(posProfileItemGroups.posProfileId, id),
          eq(posProfileItemGroups.tenantId, session.user.tenantId),
        ),
        with: {
          category: true,
        },
      })

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [profile.branchId] })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/item-groups', error)
    return NextResponse.json({ error: 'Failed to update item groups' }, { status: 500 })
  }
}

// PUT - Add a single category to a profile
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, posProfileAddCategorySchema)
    if (!parsed.success) return parsed.response
    const { categoryId } = parsed.data

    return await withTenant(session, async (db) => {
      // The stamped parent is loaded first (station 1.9b, P).
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // The write of a child row needs the register itself to be inside the
      // scope of the person (station 1.9b, P).
      assertRowFoundInScope(scopeOf(session), profile)

      // Station 0189: lock pos_profiles FOR NO KEY UPDATE before reading or adding
      // pos_profile_item_groups so concurrent PUT/DELETE /api/pos-profiles/[id] and
      // DELETE /api/warehouses/[id] serialize on the profile before touching unique
      // keys or tenant_usage.
      const [lockedProfile] = await db
        .select({ id: posProfiles.id })
        .from(posProfiles)
        .where(and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ))
        .for('no key update')
        .limit(1)
      if (!lockedProfile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Check if category already assigned
      const existing = await db.query.posProfileItemGroups.findFirst({
        where: and(
          eq(posProfileItemGroups.posProfileId, id),
          eq(posProfileItemGroups.categoryId, categoryId),
          eq(posProfileItemGroups.tenantId, session.user.tenantId),
        ),
      })

      if (existing) {
        return NextResponse.json({ message: 'Category already assigned' })
      }

      // Add category
      await db.insert(posProfileItemGroups).values({
        tenantId: session.user.tenantId,
        posProfileId: id,
        categoryId,
      })

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [profile.branchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/item-groups', error)
    return NextResponse.json({ error: 'Failed to add category to profile' }, { status: 500 })
  }
}

// DELETE - Remove a category from a profile
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const { searchParams } = new URL(request.url)
    const categoryId = searchParams.get('categoryId')

    if (!categoryId) {
      return NextResponse.json({ error: 'categoryId query parameter is required' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {
      // The stamped parent is loaded first (station 1.9b, P).
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // The write of a child row needs the register itself to be inside the
      // scope of the person (station 1.9b, P).
      assertRowFoundInScope(scopeOf(session), profile)

      await db.delete(posProfileItemGroups)
        .where(and(
          eq(posProfileItemGroups.posProfileId, id),
          eq(posProfileItemGroups.categoryId, categoryId),
          eq(posProfileItemGroups.tenantId, session.user.tenantId),
        ))

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [profile.branchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/item-groups', error)
    return NextResponse.json({ error: 'Failed to remove category from profile' }, { status: 500 })
  }
}
