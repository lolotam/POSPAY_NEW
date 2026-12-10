import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hasPermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { suppliers } from '@/lib/db/schema'
import { and, asc, eq, ilike } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logError } from '@/lib/ai/error-logger'

/**
 * GET /api/suppliers/options — the supplier picker of the screens that only
 * need to know WHO the suppliers are.
 *
 * The answer carries the id and the name of the active suppliers of the
 * company, and nothing else: no balance, no email, no phone, no tax id. The
 * management route (GET /api/suppliers) stays a purchasing read, so a screen
 * that a person without Manage Purchases works on — a payment entry, a journal
 * entry, the item form — reads this one instead.
 *
 * One of the three permissions of the consuming screens is enough: Manage
 * Purchases, Manage Accounting or Manage Items. A cashier, a technician and a
 * POS user hold none of them and are refused.
 *
 * The read belongs to the tenant of the session: the query filters on that
 * tenant and runs inside the tenant transaction.
 *
 * Query params:
 * - search: only the suppliers whose name contains it.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const tenantId = session.user.tenantId
    const customRoleId = (session.user as Record<string, unknown>).customRoleId as
      | string
      | undefined
    const canRead =
      hasPermission(session.user.role, 'managePurchases', tenantId, customRoleId) ||
      hasPermission(session.user.role, 'manageAccounting', tenantId, customRoleId) ||
      hasPermission(session.user.role, 'manageItems', tenantId, customRoleId)
    if (!canRead) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
    }

    const search = new URL(request.url).searchParams.get('search')?.trim() || ''

    return await withTenant(session, async (db) => {
      const conditions = [eq(suppliers.tenantId, tenantId), eq(suppliers.isActive, true)]
      if (search) {
        conditions.push(ilike(suppliers.name, `%${escapeLikePattern(search)}%`))
      }

      const rows = await db
        .select({ id: suppliers.id, name: suppliers.name })
        .from(suppliers)
        .where(and(...conditions))
        .orderBy(asc(suppliers.name))
        .limit(50)

      return NextResponse.json(rows)
    })
  } catch (error) {
    logError('api/suppliers/options', error)
    return NextResponse.json({ error: 'Failed to fetch supplier options' }, { status: 500 })
  }
}
