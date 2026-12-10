import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { withTenant, type TenantDb } from '@/lib/db'
import { users, accountTenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { requirePermission, canModifyUser, checkRoleGrant, type RoleGrantActor, ROLE_ESCALATION_DENIED } from '@/lib/auth/roles'
import { logAndBroadcast, notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validatePasswordStrength } from '@/lib/utils/validation'
import { validateBody } from '@/lib/validation'
import { updateUserSchema } from '@/lib/validation/schemas/users'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

/**
 * The refusal of a grant check (QA-021): the message of the check reaches the
 * answer, and a privilege refusal is never logged as a server fault.
 */
class RoleGrantRefusal extends Error {
  readonly code = ROLE_ESCALATION_DENIED

  constructor(readonly refusal: string) {
    super(ROLE_ESCALATION_DENIED)
    this.name = 'RoleGrantRefusal'
  }
}

/**
 * The row of the caller in the company.
 *
 * The session may carry the id of the account instead of the id of the person
 * of the company (src/lib/auth/resolve-user.ts), so the row is looked up by the
 * id first and by the account after it.
 *
 * The role and the custom role are read from the database and not from the
 * session: the session carries the role the JWT was signed with, which can be
 * older than the role of the person (station 1.9, fix round 2, item 7).
 */
async function resolveActor(
  db: TenantDb,
  session: CompanySession
): Promise<{ id: string; role: string; customRoleId: string | null } | null> {
  const tenantId = session.user.tenantId

  const [byId] = await db
    .select({ id: users.id, role: users.role, customRoleId: users.customRoleId })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, session.user.id)))
    .limit(1)
  if (byId) return byId

  const accountId = session.user.accountId
  if (!accountId) return null

  const [byAccount] = await db
    .select({ id: users.id, role: users.role, customRoleId: users.customRoleId })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.accountId, accountId)))
    .limit(1)
  return byAccount ?? null
}

/** The actor of a grant check, built from the row of the caller. */
function grantActorOf(
  actor: { role: string; customRoleId: string | null },
  tenantId: string
): RoleGrantActor {
  return { role: actor.role, tenantId, customRoleId: actor.customRoleId }
}

// GET single user by ID
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // QA-008: the row of a person carries the email and the last login, so it
    // is a staff read. The id alone comes from the directory, which answers no
    // column of the user row.
    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const user = await db.query.users.findFirst({
        where: eq(users.id, id),
        columns: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
        },
      })

      if (!user) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      return NextResponse.json(user)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch user' }, { status: 500 })
  }
}

// PUT update user
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Check permission
    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, updateUserSchema)
      if (!parsed.success) return parsed.response
      const { fullName, email, role, isActive, password, expectedUpdatedAt } = parsed.data

      // QA-021: the actor of the change is the row of the caller in the
      // database, never the role the session was signed with.
      const actor = await resolveActor(db, session)
      if (!actor) {
        throw new Error('ACTOR_NOT_FOUND')
      }
      const grantActor = grantActorOf(actor, session.user.tenantId)

      // Use transaction with FOR UPDATE lock for optimistic locking
      const result = await db.transaction(async (tx) => {
        // Get current user with lock (RLS scopes the query)
        const [current] = await tx.select().from(users)
          .where(eq(users.id, id))
          .for('update')

        if (!current) {
          throw new Error('NOT_FOUND')
        }

        // Check for concurrent modification (optimistic locking)
        if (expectedUpdatedAt) {
          const clientTime = new Date(expectedUpdatedAt).getTime()
          const serverTime = current.updatedAt ? new Date(current.updatedAt).getTime() : 0
          if (serverTime > clientTime) {
            throw new Error('CONFLICT')
          }
        }

        // Prevent modifying own role or isActive status
        if (current.id === actor.id) {
          if (role !== undefined && role !== current.role) {
            throw new Error('CANNOT_MODIFY_OWN_ROLE')
          }
          if (isActive !== undefined && isActive !== current.isActive) {
            throw new Error('CANNOT_MODIFY_OWN_STATUS')
          }
        }

        // Role hierarchy: cannot modify users at or above your rank
        // Owners are protected — only another owner can modify an owner
        if (!canModifyUser(actor.role, current.role, role)) {
          throw new Error('INSUFFICIENT_RANK')
        }

        // QA-021: the actor may not touch the account of a person who holds a
        // permission the actor does not hold. A password, an email or a status
        // change is a way into the account of that person, so the check runs on
        // the role the target has now whenever the request carries one of
        // them. A request that changes nothing but the role is covered by the
        // check of the resulting role below. The owner is protected by the rank
        // check above: only an owner reaches this line for an owner.
        const touchesTheAccount =
          password !== undefined || email !== undefined || isActive !== undefined
        if (touchesTheAccount && current.role !== 'owner') {
          const currentGrant = checkRoleGrant(grantActor, {
            role: current.role,
            customRoleId: current.customRoleId,
          })
          if (!currentGrant.allowed) throw new RoleGrantRefusal(currentGrant.message)
        }

        // QA-021: a role change may not hand out a permission the actor does
        // not hold. The custom role of the target stays with the target, so the
        // check reads the role the person would end up with.
        if (role !== undefined && role !== current.role) {
          const grant = checkRoleGrant(grantActor, {
            role,
            customRoleId: current.customRoleId,
          })
          if (!grant.allowed) throw new RoleGrantRefusal(grant.message)
        }

        // A linked user's password belongs to the account; writing it here would drift from the account
        if (password && current.accountId) {
          throw new Error('LINKED_ACCOUNT_PASSWORD')
        }

        // If email is changed, check uniqueness (RLS scopes the query)
        if (email && email !== current.email) {
          const existingUser = await tx.query.users.findFirst({
            where: eq(users.email, email),
          })

          if (existingUser && existingUser.id !== id) {
            throw new Error('EMAIL_EXISTS')
          }
        }

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: new Date(),
        }

        if (fullName !== undefined) updateData.fullName = fullName
        if (email !== undefined) updateData.email = email
        if (role !== undefined) {
          updateData.role = role
        }
        if (isActive !== undefined) updateData.isActive = isActive

        // Hash new password if provided
        if (password) {
          const passwordError = validatePasswordStrength(password)
          if (passwordError) {
            throw new Error('INVALID_PASSWORD')
          }
          updateData.passwordHash = await bcrypt.hash(password, 12)
          // A changed password invalidates the sessions of the person at once
          // (src/lib/auth/index.ts reads this column).
          updateData.passwordChangedAt = new Date()
        }

        // Update user
        const [updated] = await tx.update(users)
          .set(updateData)
          .where(eq(users.id, id))
          .returning({
            id: users.id,
            email: users.email,
            fullName: users.fullName,
            role: users.role,
            isActive: users.isActive,
            lastLoginAt: users.lastLoginAt,
            createdAt: users.createdAt,
            updatedAt: users.updatedAt,
          })

        // Sync isActive to accountTenants when status changes
        if (isActive !== undefined && current.accountId) {
          await db.update(accountTenants)
            .set({ isActive, updatedAt: new Date() })
            .where(and(
              eq(accountTenants.accountId, current.accountId),
              eq(accountTenants.tenantId, session.user.tenantId)
            ))
        }

        return updated
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'user', 'updated', id)

      // B22: a deactivated person loses its live connections at once.
      if (isActive === false) {
        notifyUserScopeChanged(session.user.tenantId, id, 'disconnect')
      }

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    // QA-021: a privilege refusal is an answer of the route, not a server
    // fault, so it is never logged as one.
    if (error instanceof RoleGrantRefusal) {
      return NextResponse.json(
        { error: error.refusal, code: error.code },
        { status: 403 }
      )
    }

    const message = error instanceof Error ? error.message : ''
    logError('api/users/[id]', error)

    if (message === 'ACTOR_NOT_FOUND') {
      return NextResponse.json({ error: 'Only a staff user of the company may change a user' }, { status: 403 })
    }

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    if (message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This user was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    if (message === 'CANNOT_MODIFY_OWN_ROLE') {
      return NextResponse.json({ error: 'You cannot change your own role' }, { status: 400 })
    }
    if (message === 'CANNOT_MODIFY_OWN_STATUS') {
      return NextResponse.json({ error: 'You cannot change your own status' }, { status: 400 })
    }
    if (message === 'INSUFFICIENT_RANK') {
      return NextResponse.json({ error: 'You do not have permission to modify this user' }, { status: 403 })
    }
    if (message === 'EMAIL_EXISTS') {
      return NextResponse.json({ error: 'A user with this email already exists' }, { status: 400 })
    }
    if (message === 'LINKED_ACCOUNT_PASSWORD') {
      return NextResponse.json(
        { error: 'This user signs in with their own account; they must change the password from their account settings' },
        { status: 400 }
      )
    }
    if (message === 'INVALID_PASSWORD') {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to update user' }, { status: 500 })
  }
}

// DELETE (soft delete) user
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Check permission
    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      // QA-021: the actor of the deactivation is the row of the caller in the
      // database, never the role the session was signed with.
      const actor = await resolveActor(db, session)
      if (!actor) {
        return NextResponse.json(
          { error: 'Only a staff user of the company may deactivate a user' },
          { status: 403 }
        )
      }

      // Cannot delete self
      if (id === actor.id) {
        return NextResponse.json({ error: 'You cannot deactivate your own account' }, { status: 400 })
      }

      // Check user exists (explicit tenant predicate, WSR-012)
      const [user] = await db
        .select({
          id: users.id,
          role: users.role,
          customRoleId: users.customRoleId,
          accountId: users.accountId,
        })
        .from(users)
        .where(and(eq(users.tenantId, session.user.tenantId), eq(users.id, id)))
        .limit(1)

      if (!user) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      // Role hierarchy: cannot deactivate users at or above your rank
      if (!canModifyUser(actor.role, user.role)) {
        return NextResponse.json({ error: 'You do not have permission to deactivate this user' }, { status: 403 })
      }

      // QA-021: a deactivation may not touch a person who holds a permission
      // the actor does not hold: disabling the account of a higher-privileged
      // person is a way to take the company over.
      if (user.role !== 'owner') {
        const grant = checkRoleGrant(grantActorOf(actor, session.user.tenantId), {
          role: user.role,
          customRoleId: user.customRoleId,
        })
        if (!grant.allowed) {
          return NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 })
        }
      }

      // Soft delete - set isActive to false
      await db.update(users)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(users.tenantId, session.user.tenantId), eq(users.id, id)))

      // Sync to accountTenants if user has a linked account
      if (user.accountId) {
        await db.update(accountTenants)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(
            eq(accountTenants.accountId, user.accountId),
            eq(accountTenants.tenantId, session.user.tenantId)
          ))
      }

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'user', 'deleted', id)

      // B22: a deactivated person loses its live connections at once.
      notifyUserScopeChanged(session.user.tenantId, id, 'disconnect')

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/[id]', error)
    return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 })
  }
}
