import { NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { logError } from '@/lib/ai/error-logger'
import { setAccountPassword } from '@/lib/auth/sync-account-password'
import { validateBody } from '@/lib/validation'
import { changePasswordSchema } from '@/lib/validation/schemas/auth'

// PUT /api/account/password - Change password
export async function PUT(request: Request) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = await validateBody(request, changePasswordSchema)
    if (!parsed.success) return parsed.response

    const { currentPassword, newPassword } = parsed.data

    // Get current account
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, session.user.accountId),
    })

    if (!account) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 })
    }

    // Verify current password
    const isValidPassword = await bcrypt.compare(currentPassword, account.passwordHash)
    if (!isValidPassword) {
      return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 })
    }

    // Hash new password
    const newPasswordHash = await bcrypt.hash(newPassword, 12)

    // Update password and record the change time (invalidates existing sessions). Company
    // users keep their own copy of the hash, so account and copies change in one transaction:
    // the old password must stop working on direct company login too.
    const changedAt = new Date()
    const applied = await setAccountPassword(session.user.accountId, newPasswordHash, changedAt, {
      revoke: { reason: 'password_changed', exceptToken: session.user.sessionToken },
    })
    if (!applied) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, message: 'Password updated successfully' })
  } catch (error) {
    logError('api/account/password', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
