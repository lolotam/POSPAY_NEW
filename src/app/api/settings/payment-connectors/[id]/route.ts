import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withTenantTransaction } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { requireConnectorOwner } from '@/lib/payments/tenant-connectors/auth'
import { connectorErrorResponse } from '@/lib/payments/tenant-connectors/http'
import { setConnectorLabel } from '@/lib/payments/tenant-connectors/service'
import { setLabelSchema } from '@/lib/payments/tenant-connectors/validation'

/**
 * The name the company gave to its connection.
 *
 * The name says nothing about the provider and carries no secret: it is what
 * the company sees in its own screens.
 */

const idParamSchema = z.object({ id: z.string().uuid() })

/** PUT the name of the connection. */
export async function PUT(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireConnectorOwner()
    if (!auth.ok) return auth.response
    const tenantId = auth.session.user.tenantId

    const params = await validateParams(await context.params, idParamSchema)
    if (!params.success) return params.response

    const parsed = await validateBody(request, setLabelSchema)
    if (!parsed.success) return parsed.response

    const updated = await withTenantTransaction(auth.session, (tx) =>
      setConnectorLabel(tx, {
        tenantId,
        connectionId: params.data.id,
        label: parsed.data.label ?? '',
        userId: auth.session.user.id,
      }),
    )

    return NextResponse.json(updated)
  } catch (error) {
    const known = connectorErrorResponse(error)
    if (known) return known
    logError('api/settings/payment-connectors', error)
    return NextResponse.json({ error: 'Failed to save the name' }, { status: 500 })
  }
}
