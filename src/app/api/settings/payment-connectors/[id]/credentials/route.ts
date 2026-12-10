import { NextRequest, NextResponse } from 'next/server'
import { withTenantTransaction } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateSearchParams, validateParams } from '@/lib/validation/helpers'
import { requireConnectorOwner } from '@/lib/payments/tenant-connectors/auth'
import { connectorErrorResponse } from '@/lib/payments/tenant-connectors/http'
import {
  clearConnectorCredentials,
  setConnectorCredentials,
} from '@/lib/payments/tenant-connectors/service'
import {
  clearCredentialsQuerySchema,
  setCredentialsSchema,
} from '@/lib/payments/tenant-connectors/validation'
import { z } from 'zod'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

/**
 * The credentials of one mode of one connection of the company.
 *
 * PUT writes them: a field the company does not send keeps the value it had,
 * and the secrets are read, merged and written again in the same transaction
 * under the same lock.
 *
 * DELETE clears the credentials of a mode. The row is never removed: the
 * company disconnects by clearing its secrets, so its audit trail stays
 * complete.
 */

const idParamSchema = z.object({ id: z.string().uuid() })

/** PUT the credentials of a mode of the connection. */
export async function PUT(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireConnectorOwner()
    if (!auth.ok) return auth.response
    const session = auth.session
    const tenantId = session.user.tenantId

    const response = await withTenantTransaction(session, async (tx) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const params = await validateParams(await context.params, idParamSchema)
      if (!params.success) return params.response

      const parsed = await validateBody(request, setCredentialsSchema)
      if (!parsed.success) return parsed.response

      const updated = await setConnectorCredentials(tx, {
        tenantId,
        connectionId: params.data.id,
        mode: parsed.data.mode,
        input: {
          apiKey: parsed.data.apiKey,
          webhookSecret: parsed.data.webhookSecret,
          merchantId: parsed.data.merchantId,
        },
        userId: session.user.id,
      })

      return NextResponse.json(updated)
    })

    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const known = connectorErrorResponse(error)
    if (known) return known
    logError('api/settings/payment-connectors/credentials', error)
    return NextResponse.json({ error: 'Failed to save the credentials' }, { status: 500 })
  }
}

/** DELETE the credentials of a mode of the connection. */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireConnectorOwner()
    if (!auth.ok) return auth.response
    const session = auth.session
    const tenantId = session.user.tenantId

    const response = await withTenantTransaction(session, async (tx) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const params = await validateParams(await context.params, idParamSchema)
      if (!params.success) return params.response

      const parsed = validateSearchParams(request, clearCredentialsQuerySchema)
      if (!parsed.success) return parsed.response

      const updated = await clearConnectorCredentials(tx, {
        tenantId,
        connectionId: params.data.id,
        mode: parsed.data.mode,
        userId: session.user.id,
      })

      return NextResponse.json(updated)
    })

    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const known = connectorErrorResponse(error)
    if (known) return known
    logError('api/settings/payment-connectors/credentials', error)
    return NextResponse.json({ error: 'Failed to clear the credentials' }, { status: 500 })
  }
}
