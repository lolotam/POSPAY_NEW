import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hasPermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { suppliers } from '@/lib/db/schema'
import { and, asc, eq, ilike } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logError } from '@/lib/ai/error-logger'

/** The shape of an id the picker may ask for; anything else answers nothing. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
 * - search: only the suppliers whose name contains it. The answer is capped at
 *   50 rows, so a company with more suppliers reaches the others by name.
 * - id: the one supplier of that id, whatever its state: the item form asks
 *   for it to show the supplier an item already carries, even when that
 *   supplier is not among the first 50 or is no longer active.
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

    const searchParams = new URL(request.url).searchParams
    const search = searchParams.get('search')?.trim() || ''
    const supplierId = searchParams.get('id')?.trim() || ''

    return await withTenant(session, async (db) => {
      // The supplier an item already carries: the picker of the item form
      // loads it by id, because the first 50 active suppliers of a company
      // may not hold it.
      if (supplierId) {
        if (!UUID_PATTERN.test(supplierId)) return NextResponse.json([])
        const selected = await db
          .select({ id: suppliers.id, name: suppliers.name })
          .from(suppliers)
          .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.id, supplierId)))
          .limit(1)
        return NextResponse.json(selected)
      }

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
