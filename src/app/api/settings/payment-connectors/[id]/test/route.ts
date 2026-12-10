import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withTenantTransaction } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { testConnection } from '@/lib/payments/gateways/test-connection'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import type { GatewayConnection } from '@/lib/payments/gateways/types'
import { requireConnectorOwner } from '@/lib/payments/tenant-connectors/auth'
import { TenantConnectorError } from '@/lib/payments/tenant-connectors/errors'
import { connectorErrorResponse } from '@/lib/payments/tenant-connectors/http'
import { consumeConnectionTestQuota } from '@/lib/payments/tenant-connectors/rate-limit'
import {
  blobOf,
  lockConnector,
  readCredentials,
  recordConnectorTest,
} from '@/lib/payments/tenant-connectors/service'
import { testConnectionSchema } from '@/lib/payments/tenant-connectors/validation'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

/**
 * The test of a connection.
 *
 * The test asks the provider one question that costs nothing and takes no
 * money. The answer of the provider is never returned and never stored: only
 * the moment of the test, whether the credentials were accepted or refused,
 * and the mode that was tested.
 */

const idParamSchema = z.object({ id: z.string().uuid() })

/** POST the test of the connection in one mode. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireConnectorOwner()
    if (!auth.ok) return auth.response
    const session = auth.session
    const tenantId = session.user.tenantId

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before the body is read (B7, OD-3).
    const prepared = await withTenantTransaction(session, async (tx) => {
      requireCompanyScreen(scopeOf(session))

      const params = await validateParams(await context.params, idParamSchema)
      if (!params.success) return params.response

      const parsed = await validateBody(request, testConnectionSchema)
      if (!parsed.success) return parsed.response
      const mode = parsed.data.mode

      // Five tests a minute for one company: enough for a person who is
      // setting a connection up, and not enough to spend the quota of the
      // provider by accident.
      const quota = consumeConnectionTestQuota(tenantId)
      if (quota.limited) {
        const retryAfterSeconds = Math.max(1, Math.ceil(quota.retryAfterMs / 1000))
        return NextResponse.json(
          { error: 'Too many tests of the connection. Please try again in a moment.', code: 'RATE_LIMITED' },
          { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
        )
      }

      // The credentials are read under the lock of the row, and the call to the
      // provider happens outside the transaction: a provider that is slow must
      // not hold the lock of the company.
      const row = await lockConnector(tx, tenantId, params.data.id)
      const credentials = readCredentials(row, mode)
      if (!credentials || !credentials.apiKey) {
        throw new TenantConnectorError(
          'INVALID_CREDENTIALS',
          'The credentials of this mode are not set.',
          409,
        )
      }

      const connection: GatewayConnection = {
        id: tenantConnectionId(row.id, mode),
        ownerScope: 'tenant',
        tenantId: row.tenantId,
        provider: row.provider,
        mode,
        baseCurrency: row.baseCurrency,
        credentials: {
          apiKey: credentials.apiKey,
          webhookSecret: credentials.webhookSecret,
          ...(credentials.merchantId ? { merchantId: credentials.merchantId } : {}),
        },
      }

      // The blob that was tested is kept: the credentials may be written
      // again while the provider is answering, and the answer is then about
      // credentials that are not there any more.
      return { connection, testedBlob: blobOf(row, mode) ?? '', mode, connectionId: params.data.id }
    })

    if (prepared instanceof NextResponse) return prepared

    const result = await testConnection(prepared.connection, getGatewayFetchImpl())

    // A refused answer is a failure of the credentials, and an answer that
    // never came is a failure of nothing: the result says which one it was.
    const ok = result.outcome === 'accepted' ? true : result.outcome === 'rejected' ? false : null

    const updated = await withTenantTransaction(session, (tx) =>
      recordConnectorTest(tx, {
        tenantId,
        connectionId: prepared.connectionId,
        mode: prepared.mode,
        ok,
        result: result.outcome,
        testedBlob: prepared.testedBlob,
        userId: session.user.id,
      }),
    )

    return NextResponse.json({
      outcome: result.outcome,
      ok,
      mode: prepared.mode,
      testedAt: updated.lastTestedAt,
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const known = connectorErrorResponse(error)
    if (known) return known
    logError('api/settings/payment-connectors/test', error)
    return NextResponse.json({ error: 'Failed to test the connection' }, { status: 500 })
  }
}
