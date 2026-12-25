import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { posProfiles, posProfileUsers } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation'
import { posProfileUsersSchema, posProfileAddUserSchema } from '@/lib/validation/schemas/pos'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET users assigned to a POS profile
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // QA-008: the answer carries the email and the role of the assigned
    // people, so it is the settings read the writes of this route ask for.
    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Verify profile exists
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Station 1.9b (P): the assignments of a register are read through the
      // register. A register of another branch is invisible to a scoped
      // person, so it is answered like a register that does not exist: the
      // same body as a missing id.
      const visible = visibleRow(scopeOf(session), profile)
      if (!visible) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      const users = await db.query.posProfileUsers.findMany({
        where: and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ),
        with: {
          user: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      return NextResponse.json(users)
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/users', error)
    return NextResponse.json({ error: 'Failed to fetch profile users' }, { status: 500 })
  }
}

// POST - Replace all user assignments for a POS profile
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
    const parsed = await validateBody(request, posProfileUsersSchema)
    if (!parsed.success) return parsed.response
    const { userIds, defaultUserId } = parsed.data

    return await withTenant(session, async (db) => {
      // Verify profile exists (WSR-012: the tenant is filtered explicitly)
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Station 1.9, K7: the register is a row of a branch, so the branch it
      // carries has to be inside the scope of the person. The assignments of
      // a register are the proof of the cross-branch return (K7): a person who
      // may not work in the branch of the register may not assign anybody to
      // it.
      assertRowInScope(scopeOf(session), profile)

      // Station 0189: lock pos_profiles FOR NO KEY UPDATE before pos_profile_users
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

      // withTenant already wraps in a transaction — no nested db.transaction() which resets SET LOCAL RLS context.
      //
      // Station 1.8, K2: the assignments that are removed are locked FOR
      // UPDATE before they are deleted, so a removal serializes with a
      // checkout that locks the same assignment row.
      await db
        .select({ id: posProfileUsers.id })
        .from(posProfileUsers)
        .where(and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ))
        .orderBy(posProfileUsers.id)
        .for('update')

      await db.delete(posProfileUsers)
        .where(and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ))

      if (userIds.length > 0) {
        const userValues = userIds.map((userId: string, index: number) => ({
          tenantId: session.user.tenantId,
          posProfileId: id,
          userId,
          isDefault: defaultUserId ? userId === defaultUserId : index === 0,
        }))
        await db.insert(posProfileUsers).values(userValues)
      }

      // Fetch updated
      const updated = await db.query.posProfileUsers.findMany({
        where: and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ),
        with: {
          user: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [profile.branchId] })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/users', error)
    return NextResponse.json({ error: 'Failed to update profile users' }, { status: 500 })
  }
}

// PUT - Add a single user to a profile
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
    const parsed = await validateBody(request, posProfileAddUserSchema)
    if (!parsed.success) return parsed.response
    const { userId, isDefault } = parsed.data

    return await withTenant(session, async (db) => {
      // Verify profile exists (WSR-012: the tenant is filtered explicitly)
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Station 1.9, K7: the assignments of a register are the proof of the
      // cross-branch return, so a person who may not work in the branch of
      // the register may not assign anybody to it.
      assertRowInScope(scopeOf(session), profile)

      // Station 0189: lock pos_profiles FOR NO KEY UPDATE before reading or adding
      // pos_profile_users so concurrent PUT/DELETE /api/pos-profiles/[id] and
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

      // Check if user already assigned
      const existing = await db.query.posProfileUsers.findFirst({
        where: and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.userId, userId),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ),
      })

      if (existing) {
        // Update default status if needed
        if (isDefault !== existing.isDefault) {
          if (isDefault) {
            // Station 0189: lock pos_profile_users ordered by id before
            // clearing defaults so multi-row writes match PUT/DELETE
            // /api/pos-profiles/[id] and DELETE /api/warehouses/[id].
            await db
              .select({ id: posProfileUsers.id })
              .from(posProfileUsers)
              .where(and(
                eq(posProfileUsers.posProfileId, id),
                eq(posProfileUsers.tenantId, session.user.tenantId),
              ))
              .orderBy(posProfileUsers.id)
              .for('update')
            // Unset other defaults
            await db.update(posProfileUsers)
              .set({ isDefault: false })
              .where(and(
                eq(posProfileUsers.posProfileId, id),
                eq(posProfileUsers.tenantId, session.user.tenantId),
              ))
          }
          await db.update(posProfileUsers)
            .set({ isDefault })
            .where(and(
              eq(posProfileUsers.id, existing.id),
              eq(posProfileUsers.tenantId, session.user.tenantId),
            ))
        }
        return NextResponse.json({ message: 'User already assigned', updated: true })
      }

      // If setting as default, unset others
      if (isDefault) {
        // Station 0189: lock pos_profile_users ordered by id before clearing
        // defaults so multi-row writes match PUT/DELETE /api/pos-profiles/[id]
        // and DELETE /api/warehouses/[id].
        await db
          .select({ id: posProfileUsers.id })
          .from(posProfileUsers)
          .where(and(
            eq(posProfileUsers.posProfileId, id),
            eq(posProfileUsers.tenantId, session.user.tenantId),
          ))
          .orderBy(posProfileUsers.id)
          .for('update')
        await db.update(posProfileUsers)
          .set({ isDefault: false })
          .where(and(
            eq(posProfileUsers.posProfileId, id),
            eq(posProfileUsers.tenantId, session.user.tenantId),
          ))
      }

      // Add user
      await db.insert(posProfileUsers).values({
        tenantId: session.user.tenantId,
        posProfileId: id,
        userId,
        isDefault,
      })

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [profile.branchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/users', error)
    return NextResponse.json({ error: 'Failed to add user to profile' }, { status: 500 })
  }
}

// DELETE - Remove a user from a profile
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
    const userId = searchParams.get('userId')

    if (!userId) {
      return NextResponse.json({ error: 'userId query parameter is required' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9, K7: the assignments of a register are the proof of the
      // cross-branch return, so a person who may not work in the branch of
      // the register may not remove anybody from it.
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })
      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }
      assertRowInScope(scopeOf(session), profile)

      // Station 1.8, K2: the assignment that is removed is locked FOR
      // UPDATE before it is deleted, so a removal serializes with a
      // checkout that locks the same assignment row.
      await db
        .select({ id: posProfileUsers.id })
        .from(posProfileUsers)
        .where(and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.userId, userId),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ))
        .orderBy(posProfileUsers.id)
        .for('update')

      await db.delete(posProfileUsers)
        .where(and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.userId, userId),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ))

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [profile.branchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/users', error)
    return NextResponse.json({ error: 'Failed to remove user from profile' }, { status: 500 })
  }
}
