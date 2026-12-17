import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { lockAccountExclusive } from '@/lib/db/account-lock'
import { accounts, users } from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { adminAudit, withRateLimit, adminRateLimitKey, STRICT_LIMIT, validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { sysUpdateUserSchema } from '@/lib/validation/schemas/sys-control'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { notifySessionsEnded, type EndedSessions } from '@/lib/auth/session-bump'

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    // Rate limiting
    const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/users', STRICT_LIMIT)
    if (rateLimited) return rateLimited

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, sysUpdateUserSchema)
    if (!parsed.success) return parsed.response
    const { isActive, deactivationReason } = parsed.data

    // One transaction: the account row is locked, so the state read here is the
    // state the update writes, and the sessions of every linked person end with it.
    const outcome = await db.transaction(async (tx) => {
      const ended: EndedSessions[] = []
      const [account] = await tx
        .select({ id: accounts.id, email: accounts.email, isActive: accounts.isActive })
        .from(accounts)
        .where(eq(accounts.id, id))
        .for('update')

      if (!account) return null

      const updateData: Record<string, unknown> = {
        updatedAt: new Date(),
      }
      const details: Record<string, unknown> = {
        email: account.email,
      }
      let stateChanges = false

      // Handle activation/deactivation
      if (isActive !== undefined) {
        const next = Boolean(isActive)
        updateData.isActive = next
        details.isActive = { from: account.isActive, to: next }
        stateChanges = next !== account.isActive

        if (!next) {
          // Deactivating
          updateData.deactivatedAt = new Date()
          updateData.deactivationReason = deactivationReason || null
          details.deactivationReason = deactivationReason
        } else {
          // Reactivating
          updateData.deactivatedAt = null
          updateData.deactivationReason = null
        }
      }

      // A real change of the state of the account ends every company session of
      // every person linked to it, in the same transaction. The same state again
      // is not a change: nothing ends. Lock the users rows via this update before
      // taking the advisory lock, matching the shift close's users-to-account
      // lock order.
      if (stateChanges) {
        const rows = await tx
          .update(users)
          .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
          .where(eq(users.accountId, id))
          .returning({ tenantId: users.tenantId, userId: users.id })
        ended.push(...rows)
      }

      if (isActive !== undefined) await lockAccountExclusive(tx, id)

      // Update account
      await tx.update(accounts)
        .set(updateData)
        .where(eq(accounts.id, id))

      return { details, ended }
    })

    if (!outcome) {
      return NextResponse.json({ error: 'User not found', code: 'USER_NOT_FOUND' }, { status: 404 })
    }

    // The live connections of the linked people end after the commit.
    notifySessionsEnded(outcome.ended)

    // Audit log
    await adminAudit.update(session.superAdminId, 'user', id, outcome.details)

    return NextResponse.json({ success: true })
  } catch (error) {
    logError('api/sys-control/users/[id]', error)
    return NextResponse.json({ error: 'Failed to update user', code: 'USER_UPDATE_FAILED' }, { status: 500 })
  }
}
