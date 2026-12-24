import { z } from 'zod'
import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, visibleRow } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db'
import { purchases } from '@/lib/db/schema'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse, uomPermissionError, uomUnauthorizedResponse } from '@/lib/uom/http'
import { parsePurchaseReturnPreviewRequest, previewPurchaseReturn } from '@/lib/uom/returns'
import { isValidUuid } from '@/lib/uom/snapshot'
import { validateBody } from '@/lib/validation'

// POST /api/purchases/[id]/return-preview - read-only preview of a supplier return.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authWithCompany()
    if (!session) return uomUnauthorizedResponse()

    const denied = uomPermissionError(requirePermission(session, 'managePurchases'))
    if (denied) return denied

    const { id } = await params
    if (!isValidUuid(id)) {
      const invalidId = uomErrorResponse(uomError('UOM_REFERENCE_INVALID', 'Invalid purchase identifier'))
      if (invalidId) return invalidId
    }

    const body = await validateBody(request, z.unknown(), { strictBody: true })
    if (!body.success) return body.response
    const parsed = parsePurchaseReturnPreviewRequest(body.data)

    const preview = await withTenantTransaction(session, async (tx) => {
      const [purchase] = await tx
        .select()
        .from(purchases)
        .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
        .limit(1)

      const visible = visibleRow(scopeOf(session), purchase)
      if (!visible) {
        throw uomError('UOM_REFERENCE_INVALID', 'The original purchase is unavailable or outside your scope')
      }

      return previewPurchaseReturn(tx, {
        tenantId: session.user.tenantId,
        scope: scopeOf(session),
        purchase: visible,
        request: parsed,
      })
    }, { readSnapshot: true })

    return NextResponse.json(preview)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    const hierarchy = hierarchyErrorResponse(error)
    if (hierarchy) return hierarchy
    console.error('Purchase return preview error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
