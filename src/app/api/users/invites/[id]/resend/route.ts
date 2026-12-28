import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { staffInvites, tenants } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { canModifyUser, checkRoleGrant } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal } from '@/lib/auth/actor'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { resolveRecipientLocale, savedLocaleOfAccountEmail } from '@/lib/notifications/recipient-locale'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { loadBranchScope, requireCompanyScreen } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isMobileInviteVerifier } from '@/lib/mobile/invite-token'

/** What one run of the transaction answers: a refusal, or the resend it committed. */
type ResendOutcome =
  | { refusal: NextResponse }
  | {
      email: string
      token: string
      role: string
      companyName: string | null
      newExpiry: Date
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

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // QA-021 (fix round 3): the read of the actor, the grant check and the
    // write of the expiry run in ONE transaction. The actor row used to be read
    // in a transaction of its own, so the role it carried could be older than
    // the role of the person by the time the invitation was extended.
    //
    // The transaction runs on the privileged connection because `staff_invites`
    // is a platform table without a tenant column: app_user holds no UPDATE on
    // it (migration 0138), so the write cannot run inside withTenant. Every
    // read of the transaction therefore filters on the tenant of the session
    // itself: the row of the actor, the scope of that row and the tenant name.
    const outcome = await withoutTenant(async (tx): Promise<ResendOutcome> => {
      // The guard of the operation and the grant check both read the ACTIVE
      // row of the caller in this company. The session carries the role the
      // JWT was signed with, which can be older than the role of the person,
      // so it decides nothing here.
      const actor = await resolveActiveActor(tx, session)
      if (!actor) {
        return {
          refusal: NextResponse.json(
            { error: 'Only a staff user of the company may resend an invitation' },
            { status: 403 }
          ),
        }
      }

      // Station 1.9b: the invitations are the administration of the company,
      // so the screen is a company screen and a scoped person is refused before
      // the invitation is read (B7, OD-3). The scope is the scope of the row
      // of the actor, the same row the guards below use.
      requireCompanyScreen(await loadBranchScope(tx, session.user.tenantId, actor.id))

      const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageUsers')
      if (permError) return { refusal: permError }

      // Fetch the invite
      const invite = await tx.query.staffInvites.findFirst({
        where: eq(staffInvites.id, id),
      })

      if (!invite || isMobileInviteVerifier(invite.token)) {
        return { refusal: NextResponse.json({ error: 'Invite not found' }, { status: 404 }) }
      }

      if (invite.acceptedAt) {
        return {
          refusal: NextResponse.json({ error: 'Invite has already been accepted' }, { status: 400 }),
        }
      }

      // Verify the invite includes the current tenant
      const assignments = invite.tenantAssignments as Array<{ tenantId: string; role: string }>
      const assignment = assignments.find(a => a.tenantId === session.user.tenantId)

      if (!assignment) {
        return { refusal: NextResponse.json({ error: 'Invite not found' }, { status: 404 }) }
      }

      // QA-021: the expiry is a property of the whole invite record, so a record
      // that covers another company is never extended by a person who only holds
      // Manage Users in this one.
      if (assignments.length > 1) {
        return {
          refusal: NextResponse.json(
            {
              error: 'This invitation covers another company, so its expiry cannot be extended here.',
              code: 'INVITE_COVERS_OTHER_COMPANIES',
            },
            { status: 403 }
          ),
        }
      }

      // QA-021: a resend hands the role out again, so it passes the same gates
      // as the creation of the invitation: the rank of the role and the
      // permissions it carries.
      if (!canModifyUser(actor.role, assignment.role)) {
        return {
          refusal: NextResponse.json(
            { error: 'You do not have permission to resend this invitation' },
            { status: 403 }
          ),
        }
      }

      const grant = checkRoleGrant(grantActorOf(actor, session.user.tenantId), {
        role: assignment.role,
      })
      if (!grant.allowed) {
        return {
          refusal: NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 }),
        }
      }

      // Extend expiry by 7 days from now
      const newExpiry = new Date()
      newExpiry.setDate(newExpiry.getDate() + 7)

      await tx.update(staffInvites)
        .set({ expiresAt: newExpiry })
        .where(eq(staffInvites.id, id))

      // The name of the company for the email, read in the same transaction.
      const tenant = await tx.query.tenants.findFirst({
        where: eq(tenants.id, session.user.tenantId),
      })

      return {
        email: invite.email,
        token: invite.token,
        role: assignment.role,
        companyName: tenant?.name ?? null,
        newExpiry,
      }
    })
    if ('refusal' in outcome) return outcome.refusal

    // Re-send invite email, after the transaction committed. The language is
    // resolved again against the destination of the invitation, so a resend
    // never reuses the language of the person who asks for it.
    const inviteUrl = `${process.env.NEXTAUTH_URL || ''}/invite/${outcome.token}`
    try {
      await sendStaffInviteEmail({
        email: outcome.email,
        inviterName: session.user.name || 'A team member',
        companyName: outcome.companyName || session.user.tenantName || 'the company',
        role: outcome.role,
        inviteUrl,
        locale: resolveRecipientLocale({
          saved: await savedLocaleOfAccountEmail(outcome.email),
        }),
      })
    } catch (emailError) {
      logError('api/users/invites/[id]/resend', emailError)
    }

    return NextResponse.json({
      success: true,
      expiresAt: outcome.newExpiry,
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/invites/[id]/resend', error)
    return NextResponse.json({ error: 'Failed to resend invite' }, { status: 500 })
  }
}
