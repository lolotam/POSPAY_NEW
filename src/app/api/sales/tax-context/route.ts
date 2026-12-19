import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hasPermission, type Permission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { accountingSettings, costCenters, taxTemplateItems, taxTemplates } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'

/**
 * The tax context of the screens that price a document.
 *
 * The screens of a sale, of a point of sale and of a work order have to know
 * the tax templates of the company to price a line the way the route of the
 * sale prices it. The templates live behind the accounting module, and that
 * module is read by the people of the accounting: a cashier has no
 * `viewAccounting`, and a branch-scoped person is refused by the company
 * screen of that module (review round 2, P1-1).
 *
 * This route answers the templates of the company to the people who are
 * allowed to price a document. It reads no amount and no ledger: the
 * templates are the price rules of the company, and a cashier cannot post
 * with them.
 */
const PRICING_PERMISSIONS: Permission[] = [
  'createSales',
  'manageSales',
  'invoiceWorkOrders',
  'manageWorkOrders',
]

export async function GET(_request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const user = session.user as Record<string, unknown>
    const mayPrice = PRICING_PERMISSIONS.some((permission) =>
      hasPermission(
        String(user.role ?? ''),
        permission,
        session.user.tenantId,
        (user.customRoleId as string | undefined) ?? null,
      ),
    )
    const displayOnly = !mayPrice && user.businessType === 'restaurant' && hasPermission(
      String(user.role ?? ''), 'takeRestaurantOrders', session.user.tenantId,
      (user.customRoleId as string | undefined) ?? null,
    )
    if (!mayPrice && !displayOnly) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    return await withTenant(session, async (db) => {
      // The tenant is named in the query itself: the templates of another
      // company never answer here, even when RLS does not apply (principle I).
      const templates = await db.query.taxTemplates.findMany({
        where: and(
          eq(taxTemplates.tenantId, session.user.tenantId),
          eq(taxTemplates.isActive, true),
        ),
        with: { items: { where: eq(taxTemplateItems.tenantId, session.user.tenantId) } },
        orderBy: (tt, { asc }) => [asc(tt.name)],
      })

      const settings = await db.query.accountingSettings.findFirst({
        where: eq(accountingSettings.tenantId, session.user.tenantId),
        columns: { defaultTaxTemplateId: true },
      })

      // Whether the company has an active cost center. It is a yes or no, no
      // accounting data, so the screens that price a document may require a
      // cost center at checkout without reading the accounting module.
      const [costCenter] = displayOnly ? [] : await db.select({ id: costCenters.id })
        .from(costCenters)
        .where(and(
          eq(costCenters.tenantId, session.user.tenantId),
          eq(costCenters.isGroup, false),
          eq(costCenters.isActive, true),
        ))
        .limit(1)

      return NextResponse.json({
        templates: templates.map((template) => ({
          id: template.id,
          name: template.name,
          items: template.items.map((item) => ({
            // The stable id of the component: the breakdown a screen sends
            // carries it, so the server keys every amount by it.
            id: item.id,
            taxName: item.taxName,
            rate: item.rate,
            accountId: displayOnly ? null : item.accountId,
            includedInPrice: item.includedInPrice,
          })),
        })),
        defaultTemplateId: settings?.defaultTaxTemplateId ?? null,
        hasCostCenters: !!costCenter,
      })
    })
  } catch (error) {
    logError('api/sales/tax-context', error)
    return NextResponse.json({ error: 'Failed to fetch the tax context' }, { status: 500 })
  }
}
