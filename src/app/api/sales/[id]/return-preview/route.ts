import { z } from 'zod'
import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, visibleRow } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db'
import { sales } from '@/lib/db/schema'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse, uomPermissionError, uomUnauthorizedResponse } from '@/lib/uom/http'
import { GiftCardNotReturnableError, parseSaleReturnPreviewRequest, previewSaleReturn } from '@/lib/uom/returns'
import { isValidUuid } from '@/lib/uom/snapshot'
import { validateBody } from '@/lib/validation'

// POST /api/sales/[id]/return-preview - read-only preview of a customer return.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authWithCompany()
    if (!session) return uomUnauthorizedResponse()

    const denied = uomPermissionError(requirePermission(session, 'processReturns'))
    if (denied) return denied

    const { id } = await params
    if (!isValidUuid(id)) {
      const invalidId = uomErrorResponse(uomError('UOM_REFERENCE_INVALID', 'Invalid sale identifier'))
      if (invalidId) return invalidId
    }

    const body = await validateBody(request, z.unknown(), { strictBody: true })
    if (!body.success) return body.response
    const parsed = parseSaleReturnPreviewRequest(body.data)

    const preview = await withTenantTransaction(session, async (tx) => {
      const [sale] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.id, id), eq(sales.tenantId, session.user.tenantId)))
        .limit(1)

      const visible = visibleRow(scopeOf(session), sale)
      if (!visible) {
        throw uomError('UOM_REFERENCE_INVALID', 'The original sale is unavailable or outside your scope')
      }

      return previewSaleReturn(tx, {
        tenantId: session.user.tenantId,
        scope: scopeOf(session),
        sale: visible,
        request: parsed,
      })
    }, { readSnapshot: true })

    return NextResponse.json(preview)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    if (error instanceof GiftCardNotReturnableError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      )
    }
    const hierarchy = hierarchyErrorResponse(error)
    if (hierarchy) return hierarchy
    console.error('Sale return preview error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
