import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { tenants, users } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { logError } from '@/lib/ai/error-logger'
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
      updateData.sessionVersion = sql`${users.sessionVersion} + 1`
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${companyId}, true)`)
      // K2: the branch scope of the transaction, next to the tenant scope.
      await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

      // Read first, in the same tenant-scoped transaction, so a linked user is refused
      // before any field (not just the password) is written.
      const target = await tx.query.users.findFirst({
        where: and(eq(users.id, userId), eq(users.tenantId, companyId)),
        columns: { id: true, accountId: true, isActive: true },
      })
      if (!target) return { kind: 'not_found' as const }

      // A linked user's password lives on their account (synced to this row); an owner
      // setting it here would be overwritten at the next account change and bypass the account.
      if (password && target.accountId) return { kind: 'linked' as const }

      // A real change of the state ends every company session opened before it, in
      // the same statement. The same state again is not a change.
      const set = { ...updateData }
      if (isActive !== undefined && isActive !== target.isActive) {
        set.sessionVersion = sql`${users.sessionVersion} + 1`
      }

      const [row] = await tx.update(users)
        .set(set)
        .where(and(
          eq(users.id, userId),
          eq(users.tenantId, companyId)
        ))
        .returning()
      return row ? { kind: 'updated' as const, row } : { kind: 'not_found' as const }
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
