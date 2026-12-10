import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { db, withTenant } from '@/lib/db'
import { staffInvites, tenants } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { canModifyUser, checkRoleGrant } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal, type ActiveActor } from '@/lib/auth/actor'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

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

    // Station 1.9b: the invitations are the administration of the company, so
    // the screen is a company screen: a scoped person is refused before any
    // read (B7, OD-3). The check opens its own tenant transaction, because
    // this handler reads through the privileged connection.
    //
    // QA-021 (fix round 2): the guard of the operation and the grant check both
    // read the ACTIVE row of the caller in this company inside that
    // transaction. The session carries the role the JWT was signed with, which
    // can be older than the role of the person, so it decides nothing here.
    const actorOutcome = await withTenant(
      session,
      async (tdb): Promise<{ refusal: NextResponse } | { actor: ActiveActor }> => {
        requireCompanyScreen(scopeOf(session))
        const actor = await resolveActiveActor(tdb, session)
        if (!actor) {
          return {
            refusal: NextResponse.json(
              { error: 'Only a staff user of the company may resend an invitation' },
              { status: 403 }
            ),
          }
        }
        const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageUsers')
        if (permError) return { refusal: permError }
        return { actor }
      }
    )
    if ('refusal' in actorOutcome) return actorOutcome.refusal
    const actor = actorOutcome.actor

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

    const grant = checkRoleGrant(grantActorOf(actor, session.user.tenantId), {
      role: assignment.role,
    })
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
