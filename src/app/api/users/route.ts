import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { db } from '@/lib/db'
import { users, userWarehouses, warehouses, staffInvites, tenants } from '@/lib/db/schema'
import { eq, and, inArray, isNull, gt, sql } from 'drizzle-orm'
import { requirePermission, canModifyUser, checkRoleGrant } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal } from '@/lib/auth/actor'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { resolveRecipientLocale, savedLocaleOfAccountEmail } from '@/lib/notifications/recipient-locale'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation'
import { createInviteSchema } from '@/lib/validation/schemas/users'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'

// GET all users for the tenant with optional role filter
// Query params:
// - role: Filter by specific role (owner, manager, cashier, technician)
// - activeOnly: Set to 'true' to only return active users (for dropdowns)
// - includeWarehouses: Set to 'true' to include warehouse assignments
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // QA-008: the staff list is a staff read. A person who may not manage the
    // users of the company gets no list of them, whatever the query is.
    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    const { searchParams } = new URL(request.url)
    const roleFilter = searchParams.get('role')
    const activeOnly = searchParams.get('activeOnly') === 'true'
    const includeWarehouses = searchParams.get('includeWarehouses') === 'true'

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build conditions (tenantId filter handled by RLS)
      const conditions = []
      if (roleFilter) {
        conditions.push(eq(users.role, roleFilter as 'owner' | 'manager' | 'cashier' | 'technician'))
      }
      if (activeOnly) {
        conditions.push(eq(users.isActive, true))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const result = await db.query.users.findMany({
        where: whereClause,
        orderBy: (users, { asc }) => [asc(users.fullName)],
        columns: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
          // Exclude passwordHash for security
        },
      })

      // Include warehouse assignments if requested (RLS scopes the query)
      if (includeWarehouses && result.length > 0) {
        const userIds = result.map(u => u.id)

        // Station 1.9b, B13: the stock locations of a person reach a branch
        // through the warehouse, so a scoped person only reads the stock
        // locations of their own branches. A company-wide person reads every
        // stock location: the filter is empty for them, so the answer stays
        // exactly the same as before.
        const assignmentConditions: ReturnType<typeof eq>[] = [
          eq(userWarehouses.isActive, true),
          inArray(userWarehouses.userId, userIds),
        ]
        const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
        if (scoped) assignmentConditions.push(scoped)

        const warehouseAssignments = await db
          .select({
            userId: userWarehouses.userId,
            warehouseId: userWarehouses.warehouseId,
            warehouseName: warehouses.name,
            warehouseCode: warehouses.code,
            isDefault: warehouses.isDefault,
          })
          .from(userWarehouses)
          .innerJoin(warehouses, eq(userWarehouses.warehouseId, warehouses.id))
          .where(and(...assignmentConditions))

        // Group by user
        const assignmentsByUser = new Map<string, Array<{ warehouseId: string; warehouse: { id: string; name: string; code: string; isDefault: boolean } }>>()
        for (const a of warehouseAssignments) {
          if (!assignmentsByUser.has(a.userId)) {
            assignmentsByUser.set(a.userId, [])
          }
          assignmentsByUser.get(a.userId)!.push({
            warehouseId: a.warehouseId,
            warehouse: {
              id: a.warehouseId,
              name: a.warehouseName,
              code: a.warehouseCode,
              isDefault: a.isDefault,
            },
          })
        }

        // Add to results
        const resultWithWarehouses = result.map(user => ({
          ...user,
          warehouses: assignmentsByUser.get(user.id) || [],
        }))

        return NextResponse.json(resultWithWarehouses)
      }

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/users', error)
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 })
  }
}

// POST create new user or send invite
// Only requires email + role. Always creates a staff invite and sends an email,
// regardless of whether the email already has an account. warehouseIds is
// accepted by the schema but not applied (no user row exists until acceptance).
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The quota lookup
    // reads the pool outside the transaction, so the refusal opens a short
    // transaction of its own.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Check if email already exists as a user in this tenant (RLS scopes the query)
    const outcome = await withTenant(session, async (tenantDb) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // QA-021 (fix round 2): the guard of the operation and the grant check
      // both read the ACTIVE row of the caller in this company inside the
      // transaction. The session carries the role the JWT was signed with,
      // which can be older than the role of the person, so it decides nothing.
      const actor = await resolveActiveActor(tenantDb, session)
      if (!actor) {
        return { error: NextResponse.json({ error: 'Only a staff user of the company may invite a user' }, { status: 403 }) }
      }
      const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageUsers')
      if (permError) return { error: permError }

      const parsed = await validateBody(request, createInviteSchema)
      if (!parsed.success) return { error: parsed.response }

      const { email, role } = parsed.data

      // email is already normalized (lowercased + trimmed) by Zod emailSchema
      const normalizedEmail = email

      // Business rule: 'owner' cannot be created via POS, only through account dashboard
      if (role === 'owner') {
        return { error: NextResponse.json({ error: 'Invalid role. Owner role can only be assigned through account management.' }, { status: 400 }) }
      }

      // Role hierarchy: cannot create users at or above your own level
      if (!canModifyUser(actor.role, role, role)) {
        return { error: NextResponse.json({ error: 'You cannot create users with this role' }, { status: 403 }) }
      }

      // QA-021: a person may only hand out a role whose permissions they hold
      // themselves. The refusal carries a stable code.
      const grant = checkRoleGrant(grantActorOf(actor, session.user.tenantId), { role })
      if (!grant.allowed) {
        return { error: NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 }) }
      }

      const existingUser = await tenantDb.query.users.findFirst({
        where: eq(users.email, normalizedEmail),
      })

      if (existingUser) {
        return { error: NextResponse.json({ error: 'A user with this email already exists in this company' }, { status: 400 }) }
      }

      return { normalizedEmail, role }
    })

    // The callback answers `{ error }` for a refusal and `{ normalizedEmail, role }`
    // otherwise; the member without `error` carries `error?: undefined`.
    if ('error' in outcome && outcome.error) return outcome.error

    const { normalizedEmail, role } = outcome

    // Every email goes through the invite flow, whether or not a global account
    // exists. This keeps the response identical (no account enumeration) and
    // means nobody is added to a tenant without the invitee's own consent.
    // Check for an existing pending invite to the same email for this tenant.
    // Station 1.9b, B6: the privileged handle reads the global invite table
    // (staff_invites). That table has no branch dimension and no tenant
    // column, so it cannot be read through the tenant handle of the request.
    const existingInvite = await db.query.staffInvites.findFirst({
      where: and(
        eq(staffInvites.email, normalizedEmail),
        isNull(staffInvites.acceptedAt),
        gt(staffInvites.expiresAt, new Date()),
        sql`${staffInvites.tenantAssignments} @> ${JSON.stringify([{ tenantId: session.user.tenantId }])}::jsonb`
      ),
    })

    if (existingInvite) {
      return NextResponse.json({ error: 'An invitation has already been sent to this email' }, { status: 400 })
    }

    // Get tenant name for the email.
    // Station 1.9b, B6: the privileged handle reads the company row itself
    // (tenants), a table without a branch dimension.
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, session.user.tenantId),
    })

    // Generate invite token
    const token = crypto.randomBytes(32).toString('hex')
    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + 7)

    // Station 1.9b, B6: the privileged handle writes the global invite table
    // (staff_invites), a table without a branch dimension and without a
    // tenant column.
    const [invite] = await db.insert(staffInvites).values({
      email: normalizedEmail,
      token,
      tenantAssignments: [{ tenantId: session.user.tenantId, role }],
      invitedBy: session.user.accountId,
      expiresAt,
    }).returning()

    // Send invite email. The invitation is written in the language of the
    // person it invites, when an account that owns that address has saved
    // one. The language of the inviter decides nothing, and an invitation
    // with no such account is written in Arabic.
    const inviteUrl = `${process.env.NEXTAUTH_URL || ''}/invite/${token}`
    try {
      await sendStaffInviteEmail({
        email: normalizedEmail,
        inviterName: session.user.name || 'A team member',
        companyName: tenant?.name || session.user.tenantName || 'the company',
        role,
        inviteUrl,
        locale: resolveRecipientLocale({
          saved: await savedLocaleOfAccountEmail(normalizedEmail),
        }),
      })
    } catch (emailError) {
      logError('api/users', emailError)
      // Don't fail the request — invite is created, email may not have sent
    }

    return NextResponse.json({
      mode: 'invited',
      invite: {
        id: invite.id,
        email: invite.email,
        role,
        expiresAt: invite.expiresAt,
      },
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users', error)
    return NextResponse.json({ error: 'Failed to create user' }, { status: 500 })
  }
}
