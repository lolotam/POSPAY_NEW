import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { users, accountTenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { requirePermission, canModifyUser, checkRoleGrant, ROLE_ESCALATION_DENIED } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal } from '@/lib/auth/actor'
import { raiseSessionVersion } from '@/lib/auth/session-bump'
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

    // Execute with RLS tenant context
    const outcome = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // QA-021 (fix round 2): the guard of the operation and the grant check
      // both read the ACTIVE row of the caller in this company inside the
      // transaction. The session carries the role the JWT was signed with,
      // which can be older than the role of the person, so it decides nothing.
      const actor = await resolveActiveActor(db, session)
      if (!actor) {
        return NextResponse.json(
          { error: 'Only a staff user of the company may change a user' },
          { status: 403 }
        )
      }
      const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageUsers')
      if (permError) return permError

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, updateUserSchema)
      if (!parsed.success) return parsed.response
      const { fullName, email, role, isActive, password, expectedUpdatedAt } = parsed.data

      const grantActor = grantActorOf(actor, session.user.tenantId)

      // Hash outside the lock: bcrypt at cost 12 would hold the row ~200-300 ms.
      // The weak-password refusal stays inside the transaction, in the same order.
      const newPasswordHash =
        password && !validatePasswordStrength(password) ? await bcrypt.hash(password, 12) : undefined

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

        // Every real change of the identity, of the authority or of the state of
        // the person ends every session opened before it, in the same statement.
        // The same value again is not a change, so nothing ends.
        let ended = false

        if (fullName !== undefined) updateData.fullName = fullName
        if (email !== undefined) {
          updateData.email = email
          if (email !== current.email) {
            updateData.sessionVersion = raiseSessionVersion
            ended = true
          }
        }
        if (role !== undefined) {
          updateData.role = role
          if (role !== current.role) {
            updateData.sessionVersion = raiseSessionVersion
            ended = true
          }
        }
        if (isActive !== undefined) {
          updateData.isActive = isActive
          // The jwt callback refuses an inactive row, and the raised version keeps
          // a token invalid whatever the row says later.
          if (isActive !== current.isActive) {
            updateData.sessionVersion = raiseSessionVersion
            ended = true
          }
        }

        // Hash new password if provided
        if (password) {
          if (newPasswordHash === undefined) {
            throw new Error('INVALID_PASSWORD')
          }
          updateData.passwordHash = newPasswordHash
          // A changed password invalidates the sessions of the person at once
          // (src/lib/auth/index.ts reads this column).
          updateData.passwordChangedAt = new Date()
          // The version of the sessions rises in the SAME statement as the password.
          // The jwt callback compares it for equality, because the timestamp alone
          // cannot end a session that keeps refreshing (Auth.js re-signs the cookie
          // with a fresh `iat` on every refresh).
          updateData.sessionVersion = raiseSessionVersion
          ended = true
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
          await tx.update(accountTenants)
            .set({ isActive, updatedAt: new Date() })
            .where(and(
              eq(accountTenants.accountId, current.accountId),
              eq(accountTenants.tenantId, session.user.tenantId)
            ))
        }

        // S-11 (round 3): the role of a linked person is the role of the
        // membership of the account in this company. A role change that left the
        // membership behind would hand the old role back at the next transfer
        // sign-in (src/lib/auth/index.ts signs the session with the role of the
        // membership), so the membership follows the row in the SAME transaction
        // as the write, like the state above.
        if (role !== undefined && role !== current.role && current.accountId) {
          await tx.update(accountTenants)
            .set({
              role: role as typeof accountTenants.role.enumValues[number],
              isOwner: role === 'owner',
              updatedAt: new Date(),
            })
            .where(and(
              eq(accountTenants.accountId, current.accountId),
              eq(accountTenants.tenantId, session.user.tenantId)
            ))
        }

        return { updated, ended }
      })

      return { ...result, id }
    })

    // A refusal of the guards is the answer of the route.
    if (outcome instanceof NextResponse) return outcome

    // The broadcast and the notice that closes the live connections of the person
    // go out after the commit of the write, so a connection is never closed for a
    // write that was rolled back.
    logAndBroadcast(session.user.tenantId, 'user', 'updated', outcome.id)

    // B22: a person whose sessions were ended loses its live connections at once.
    if (outcome.ended) {
      notifyUserScopeChanged(session.user.tenantId, outcome.id, 'disconnect')
    }

    return NextResponse.json(outcome.updated)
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

    // Execute with RLS tenant context
    const outcome = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) {
        return { kind: 'refused' as const, response: paramsParsed.response }
      }
      const { id } = paramsParsed.data

      // QA-021 (fix round 2): the guard of the operation and the grant check
      // both read the ACTIVE row of the caller in this company inside the
      // transaction, never the role the session was signed with.
      const actor = await resolveActiveActor(db, session)
      if (!actor) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json(
            { error: 'Only a staff user of the company may deactivate a user' },
            { status: 403 }
          ),
        }
      }
      const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageUsers')
      if (permError) return { kind: 'refused' as const, response: permError }

      // Cannot delete self
      if (id === actor.id) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json({ error: 'You cannot deactivate your own account' }, { status: 400 }),
        }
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
        return {
          kind: 'refused' as const,
          response: NextResponse.json({ error: 'User not found' }, { status: 404 }),
        }
      }

      // Role hierarchy: cannot deactivate users at or above your rank
      if (!canModifyUser(actor.role, user.role)) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json({ error: 'You do not have permission to deactivate this user' }, { status: 403 }),
        }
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
          return {
            kind: 'refused' as const,
            response: NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 }),
          }
        }
      }

      // Soft delete - set isActive to false
      // The version of the sessions rises in the same statement as the deactivation,
      // so a token of the person can never become valid again, even after a later
      // reactivation.
      await db.update(users)
        .set({ isActive: false, updatedAt: new Date(), sessionVersion: raiseSessionVersion })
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

      // The id travels out of the transaction: the notice below runs after the
      // commit, and the id of the request is no longer in scope there.
      return { kind: 'deleted' as const, id }
    })

    // A refusal of the guards is the answer of the route.
    if (outcome.kind === 'refused') return outcome.response

    // The broadcast and the notice that closes the live connections of the person
    // go out after the commit of the write, so a connection is never closed for a
    // write that was rolled back (S-19, round 3): a client that reopens a
    // connection at once reads the committed state, never the state of a
    // transaction that is still open.
    logAndBroadcast(session.user.tenantId, 'user', 'deleted', outcome.id)

    // B22: a deactivated person loses its live connections at once.
    notifyUserScopeChanged(session.user.tenantId, outcome.id, 'disconnect')

    return NextResponse.json({ success: true })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/[id]', error)
    return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 })
  }
}
