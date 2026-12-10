import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { db, withTenant, type TenantDb } from '@/lib/db'
import { staffInvites, tenants, users } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import {
  requirePermission,
  canModifyUser,
  checkRoleGrant,
  type RoleGrantActor,
} from '@/lib/auth/roles'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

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

// POST /api/users/invites/[id]/resend - Resend invite email and extend expiry
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    // Station 1.9b: the invitations are the administration of the company, so
    // the screen is a company screen: a scoped person is refused before any
    // read (B7, OD-3). The check opens its own tenant transaction, because
    // this handler reads through the privileged connection. The actor of the
    // resend is read in the same transaction (QA-021).
    const actor = await withTenant(session, async (tdb) => {
      requireCompanyScreen(scopeOf(session))
      return resolveActor(tdb, session)
    })

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Fetch the invite
    const invite = await db.query.staffInvites.findFirst({
      where: eq(staffInvites.id, id),
    })

    if (!invite) {
      return NextResponse.json({ error: 'Invite not found' }, { status: 404 })
    }

    if (invite.acceptedAt) {
      return NextResponse.json({ error: 'Invite has already been accepted' }, { status: 400 })
    }

    // Verify the invite includes the current tenant
    const assignments = invite.tenantAssignments as Array<{ tenantId: string; role: string }>
    const assignment = assignments.find(a => a.tenantId === session.user.tenantId)

    if (!assignment) {
      return NextResponse.json({ error: 'Invite not found' }, { status: 404 })
    }

    if (!actor) {
      return NextResponse.json(
        { error: 'Only a staff user of the company may resend an invitation' },
        { status: 403 }
      )
    }

    // QA-021: the expiry is a property of the whole invite record, so a record
    // that covers another company is never extended by a person who only holds
    // Manage Users in this one.
    if (assignments.length > 1) {
      return NextResponse.json(
        {
          error: 'This invitation covers another company, so its expiry cannot be extended here.',
          code: 'INVITE_COVERS_OTHER_COMPANIES',
        },
        { status: 403 }
      )
    }

    // QA-021: a resend hands the role out again, so it passes the same gates
    // as the creation of the invitation: the rank of the role and the
    // permissions it carries.
    if (!canModifyUser(actor.role, assignment.role)) {
      return NextResponse.json(
        { error: 'You do not have permission to resend this invitation' },
        { status: 403 }
      )
    }

    const grantActor: RoleGrantActor = {
      role: actor.role,
      tenantId: session.user.tenantId,
      customRoleId: actor.customRoleId,
    }
    const grant = checkRoleGrant(grantActor, { role: assignment.role })
    if (!grant.allowed) {
      return NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 })
    }

    // Extend expiry by 7 days from now
    const newExpiry = new Date()
    newExpiry.setDate(newExpiry.getDate() + 7)

    await db.update(staffInvites)
      .set({ expiresAt: newExpiry })
      .where(eq(staffInvites.id, id))

    // Get tenant name for the email
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, session.user.tenantId),
    })

    // Re-send invite email
    const inviteUrl = `${process.env.NEXTAUTH_URL || ''}/invite/${invite.token}`
    try {
      await sendStaffInviteEmail({
        email: invite.email,
        inviterName: session.user.name || 'A team member',
        companyName: tenant?.name || session.user.tenantName || 'the company',
        role: assignment.role,
        inviteUrl,
      })
    } catch (emailError) {
      logError('api/users/invites/[id]/resend', emailError)
    }

    return NextResponse.json({
      success: true,
      expiresAt: newExpiry,
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/invites/[id]/resend', error)
    return NextResponse.json({ error: 'Failed to resend invite' }, { status: 500 })
  }
}
