import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withTenantTransaction } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { requireConnectorOwner } from '@/lib/payments/tenant-connectors/auth'
import { connectorErrorResponse } from '@/lib/payments/tenant-connectors/http'
import { setConnectorMode } from '@/lib/payments/tenant-connectors/service'
import { setModeSchema } from '@/lib/payments/tenant-connectors/validation'

/**
 * The mode the company runs with.
 *
 * The live mode is only allowed when the live credentials are there: a
 * company that believes it runs with the live environment and has no live key
 * takes no money and does not know it.
 */

const idParamSchema = z.object({ id: z.string().uuid() })

/** PUT the mode of the connection. */
export async function PUT(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireConnectorOwner()
    if (!auth.ok) return auth.response
    const tenantId = auth.session.user.tenantId

    const params = await validateParams(await context.params, idParamSchema)
    if (!params.success) return params.response

    const parsed = await validateBody(request, setModeSchema)
    if (!parsed.success) return parsed.response

    const updated = await withTenantTransaction(auth.session, (tx) =>
      setConnectorMode(tx, {
        tenantId,
        connectionId: params.data.id,
        mode: parsed.data.mode,
        userId: auth.session.user.id,
      }),
    )

    return NextResponse.json(updated)
  } catch (error) {
    const known = connectorErrorResponse(error)
    if (known) return known
    logError('api/settings/payment-connectors/mode', error)
    return NextResponse.json({ error: 'Failed to save the mode' }, { status: 500 })
  }
}
