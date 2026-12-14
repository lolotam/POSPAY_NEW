import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { tenants, users, accountTenants } from '@/lib/db/schema'
import { eq, and, isNull } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { logError } from '@/lib/ai/error-logger'
import { raiseSessionVersion } from '@/lib/auth/session-bump'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { z } from 'zod'

const updateAdminSchema = z.object({
  fullName: z.string().trim().min(1).max(255).optional(),
  role: z.enum(['owner', 'manager', 'cashier', 'technician']).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),
  isActive: z.boolean().optional(),
})

// PUT /api/account/companies/[id]/admins/[userId] — Update admin user
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; userId: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id: companyId, userId } = await params

    // Verify ownership via primaryOwnerId
    const tenant = await db.query.tenants.findFirst({
      where: and(
        eq(tenants.id, companyId),
        eq(tenants.primaryOwnerId, session.user.accountId)
      ),
      columns: { id: true },
    })

    if (!tenant) {
      return NextResponse.json({ error: 'Company not found or not owned by you' }, { status: 404 })
    }

    const parsed = await validateBody(request, updateAdminSchema)
    if (!parsed.success) return parsed.response
    const { fullName, role, password, isActive } = parsed.data

    // Build update data
    const updateData: Record<string, unknown> = {}
    if (fullName !== undefined) updateData.fullName = fullName.trim()
    if (role !== undefined) updateData.role = role
    if (isActive !== undefined) updateData.isActive = isActive
    if (password) {
      updateData.passwordHash = await bcrypt.hash(password, 12)
      // The version of the sessions rises in the same statement as the password, so
      // every company session opened before this change ends at its next refresh.
      updateData.sessionVersion = raiseSessionVersion
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${companyId}, true)`)
      // K2: the branch scope of the transaction, next to the tenant scope.
      await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

      // S-01: the row of the target is read UNDER ITS LOCK, so the refusal of a
      // linked person and the decision to raise the version of the sessions are
      // taken on a row no other transaction can change before this one commits.
      const [target] = await tx
        .select({
          id: users.id,
          accountId: users.accountId,
          isActive: users.isActive,
          role: users.role,
        })
        .from(users)
        .where(and(eq(users.id, userId), eq(users.tenantId, companyId)))
        .limit(1)
        .for('update')

      if (!target) return { kind: 'not_found' as const }

      // A linked user's password lives on their account (synced to this row); an owner
      // setting it here would be overwritten at the next account change and bypass the account.
      if (password && target.accountId) return { kind: 'linked' as const }

      // A real change of the state, of the role or of the password ends every
      // company session opened before it, in the same statement. The same value
      // again is not a change.
      const set: Record<string, unknown> = { ...updateData }
      let ended = Boolean(password)
      if (isActive !== undefined && isActive !== target.isActive) {
        set.sessionVersion = raiseSessionVersion
        ended = true
      }
      if (role !== undefined && role !== target.role) {
        set.sessionVersion = raiseSessionVersion
        ended = true
      }

      // S-16: the statement that writes a password carries `account_id IS NULL`,
      // so a row that was linked to an account in spite of the lock is never given
      // a password of its own.
      const [row] = await tx
        .update(users)
        .set(set)
        .where(and(
          eq(users.id, userId),
          eq(users.tenantId, companyId),
          password ? isNull(users.accountId) : undefined,
        ))
        .returning()

      if (!row) {
        // The row changed under the checks: nothing was written.
        const [now] = await tx
          .select({ accountId: users.accountId })
          .from(users)
          .where(and(eq(users.id, userId), eq(users.tenantId, companyId)))
          .limit(1)
        return now?.accountId ? { kind: 'linked' as const } : { kind: 'not_found' as const }
      }

      // S-12: the state of a linked person is the state of the access of the
      // account to this company, so the membership follows the row.
      if (isActive !== undefined && row.accountId) {
        await tx
          .update(accountTenants)
          .set({ isActive: row.isActive, updatedAt: new Date() })
          .where(and(
            eq(accountTenants.accountId, row.accountId),
            eq(accountTenants.tenantId, companyId),
          ))
      }

      // S-11 (round 3): the role of a linked person is the role of the
      // membership of the account in this company. A demotion that left the
      // membership behind would hand the old role back at the next transfer
      // sign-in, so the membership follows the row in the SAME transaction.
      if (role !== undefined && role !== target.role && row.accountId) {
        await tx
          .update(accountTenants)
          .set({
            role,
            isOwner: role === 'owner',
            updatedAt: new Date(),
          })
          .where(and(
            eq(accountTenants.accountId, row.accountId),
            eq(accountTenants.tenantId, companyId),
          ))
      }

      return { kind: 'updated' as const, row, ended }
    })

    if (result.kind === 'linked') {
      return NextResponse.json(
        { error: 'This user signs in with their own account; they must change the password from their account settings' },
        { status: 400 }
      )
    }

    if (result.kind === 'not_found') {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const updated = result.row

    // The live connections of the person are closed at once: the tokens they
    // carry are already dead. The notice goes out after the commit.
    if (result.ended) {
      notifyUserScopeChanged(companyId, userId, 'disconnect')
    }

    return NextResponse.json({
      id: updated.id,
      fullName: updated.fullName,
      email: updated.email,
      role: updated.role,
      isActive: updated.isActive,
    })
  } catch (error) {
    logError('api/account/companies/[id]/admins/[userId] PUT', error)
    return NextResponse.json({ error: 'Failed to update admin user' }, { status: 500 })
  }
}
