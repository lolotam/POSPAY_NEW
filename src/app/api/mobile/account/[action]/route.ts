import type { NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { accounts } from '@/lib/db/schema'
import { registerAccount } from '@/lib/auth/register-account'
import { resetAccountPassword, resetStaffPassword } from '@/lib/auth/reset-password'
import { readCompanyEligibility } from '@/lib/billing/read-company-eligibility'
import { createCompanyForAccount } from '@/lib/billing/create-company'
import { DEFAULT_LOCALE } from '@/i18n/config'
import { validateBody } from '@/lib/validation/helpers'
import {
  mobileAcceptInviteSchema, mobileAccountActionSchema, mobileContactSchema, mobileCreateCompanySchema, mobileForgotSchema,
  mobileInviteSchema, mobilePreferencesSchema, mobileRegisterSchema, mobileResetSchema, mobileRolesSchema,
} from '@/lib/mobile/account-schemas'
import { requireBranchAccess } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import { readMobileRoles, withMobileTeam, writeMobileContact } from '@/lib/mobile/account-team'
import { acceptMobileInvite, issueMobileInvite } from '@/lib/mobile/invites'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileJson, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { authenticateMobileCredential, lockCurrentMobileSession, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 8192
const EMPTY = z.strictObject({})
const success = () => mobileJson({ success: true })
const signedOut = () => mobileRefusal(401, 'UNAUTHENTICATED')
const denied = () => mobileRefusal(403, 'BRANCH_DENIED')

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }): Promise<Response> {
  const operation = mobileAccountActionSchema.safeParse((await params).action)
  if (!operation.success) return mobileRefusal(404, 'NOT_FOUND')
  const action = operation.data
  const ingress = mobileIngressRefusal(request, `/api/mobile/account/${action}`)
  if (ingress) return ingress
  if (!loginBodyWithinLimit(request, MAX_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')

  async function run<T>(schema: z.ZodType<T>, handler: (input: T) => Response | Promise<Response>): Promise<Response> {
    const parsed = await validateBody(withBoundedLoginBody(request, MAX_BODY_BYTES), schema, { strictBody: true })
    return parsed.success ? handler(parsed.data) : mobileRefusal(400, 'INVALID_REQUEST')
  }

  try {
    switch (action) {
      case 'register': return await run(mobileRegisterSchema, async (input) => {
        const result = await registerAccount({ ...input, language: DEFAULT_LOCALE },
          process.env.POSPAY_MOBILE_DEMO === '1' ? async (tx, accountId) => {
            await tx.execute(sql`SELECT mobile_demo.provision_owner(${accountId}::uuid)`)
          } : undefined,
        )
        return result.code === 'CREATED' ? success() : mobileRefusal(400, result.code)
      })
      case 'forgot-password': return await run(mobileForgotSchema, () => {
        // The isolated beta has no outbound recovery channel. The public response must not disclose account existence or a reset token.
        return success()
      })
      case 'reset-password': return await run(mobileResetSchema, async ({ token, newPassword, tenantSlug }) => {
        const result = tenantSlug
          ? await resetStaffPassword(token, newPassword, tenantSlug, tenantSlug, true)
          : await resetAccountPassword(token, newPassword, true)
        return result === 'reset' ? success() : mobileRefusal(400, 'RESET_LINK_INVALID')
      })
      case 'accept-invite': return await run(mobileAcceptInviteSchema, async (input) => {
        const result = await acceptMobileInvite(input)
        if (result.kind === 'accepted') return success()
        if (result.kind === 'limited') return mobileRefusal(429, 'TOO_MANY_ATTEMPTS', { 'Retry-After': '60' })
        return mobileRefusal(400, result.kind === 'invalid' ? 'INVITE_INVALID' : 'INVITE_ACCEPT_FAILED')
      })
    }

    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)

    switch (action) {
      case 'eligibility': return await run(EMPTY, async () => {
        const checked = await withCurrentMobileSession(session, (tx) => readCompanyEligibility(session.accountId, tx))
        if (checked.kind === 'session' || checked.value.status !== 200) return signedOut()
        const { canCreateCompany, reason, nextCompanyFlow } = checked.value.eligibility
        return mobileJson({ canCreateCompany, reason, nextCompanyFlow })
      })
      case 'create-company': return await run(mobileCreateCompanySchema, async (input) => {
        const result = await createCompanyForAccount(session.accountId, input, (tx) => lockCurrentMobileSession(tx, session))
        if (result.status === 201) return mobileJson({ success: true, pending: result.body.isPending })
        if (result.status === 401 || result.status === 404) return signedOut()
        if (result.status === 403) return mobileRefusal(403, 'COMPANY_CREATION_DENIED')
        return mobileRefusal(400, 'code' in result.body && result.body.code === 'COUNTRY_NOT_SUPPORTED'
          ? 'COUNTRY_NOT_SUPPORTED' : 'INVALID_REQUEST')
      })
      case 'preferences': return await run(mobilePreferencesSchema, async ({ language }) => {
        const result = await withCurrentMobileSession(session, (tx) => tx.update(accounts)
          .set({ language, updatedAt: new Date() }).where(eq(accounts.id, session.accountId)))
        return result.kind === 'ok' ? success() : signedOut()
      })
      case 'roles': return await run(mobileRolesSchema, async ({ tenantId }) => {
        const result = await readMobileRoles(session, tenantId)
        if (result.kind === 'session') return signedOut()
        return result.kind === 'ok' ? mobileJson(result.value) : denied()
      })
      case 'invite': return await run(mobileInviteSchema, async (input) => {
        const result = await withMobileTeam(session, input.tenantId, async (tx, authority) => {
          for (const branchId of input.branchIds) requireBranchAccess(authority.scope, branchId)
          return issueMobileInvite(tx, authority, input)
        })
        if (result.kind === 'session') return signedOut()
        if (result.kind === 'denied' || result.value.kind === 'denied') return denied()
        if (result.value.kind === 'pending') return mobileRefusal(400, 'INVITE_ALREADY_PENDING')
        return mobileJson({ success: true, inviteUrl: result.value.inviteUrl })
      })
      case 'contact': return await run(mobileContactSchema, async (input) => {
        const result = await writeMobileContact(session, input)
        if (result.kind === 'session') return signedOut()
        return result.kind === 'ok' && result.value.kind === 'ok' ? success() : denied()
      })
    }
  } catch (error) {
    if (error instanceof BranchScopeError) return denied()
    return mobileUnavailableRefusal('account')
  }
}
