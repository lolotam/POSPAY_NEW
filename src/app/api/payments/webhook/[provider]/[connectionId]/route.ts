import { NextRequest, NextResponse } from 'next/server'
import { limitPublicRead } from '@/lib/auth/public-read-limit'
import type { RateLimitConfig } from '@/lib/auth/rate-limit'
import { handleGatewayWebhook } from '@/lib/payments/gateways/webhook'
import { dbConnectionSource, loadTenantConnectionRow } from '@/lib/payments/gateways/db-connection-source'
import { isUuid, tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { isGatewayProvider } from '@/lib/payments/gateways/types'
import { logError } from '@/lib/ai/error-logger'

/**
 * POST /api/payments/webhook/[provider]/[connectionId] - the provider of a
 * company calls this.
 *
 * It is the webhook of the connection of one company: the signature of the
 * notification is verified with the secrets of that company, and the rows of
 * the other companies are never read.
 *
 * The answer of an unknown connection, of a connection of another provider
 * and of a connection without a secret is the same 404: a party that guesses
 * an id learns nothing about the companies of the platform.
 */

/** The most a webhook may carry. */
const MAX_BODY_BYTES = 64 * 1024

/** The attempts of one address in a minute. */
const WEBHOOK_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 120,
  windowMs: 60_000,
  category: 'payment-webhook',
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string; connectionId: string }> }
) {
  try {
    const { provider, connectionId } = await params

    if (!isGatewayProvider(provider) || !isUuid(connectionId)) {
      return NextResponse.json({ error: 'Unknown payment provider' }, { status: 404 })
    }

    const limited = await limitPublicRead(request, WEBHOOK_RATE_LIMIT)
    if (limited) return limited

    // The connection is read before the body: without a connection of this
    // provider there is nothing to verify a signature with.
    let row
    try {
      row = await loadTenantConnectionRow(connectionId)
    } catch (error) {
      logError('api/payments/webhook', error)
      return NextResponse.json(
        { error: 'The payment connections cannot be read right now' },
        { status: 503 },
      )
    }

    const hasSecret = !!row && (!!row.sandboxSecretEnc || !!row.liveSecretEnc)
    if (!row || row.provider !== provider || !hasSecret) {
      return NextResponse.json({ error: 'Unknown payment provider' }, { status: 404 })
    }

    const declaredLength = Number(request.headers.get('content-length') ?? '0')
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'The webhook is too large' }, { status: 413 })
    }

    const rawBody = await request.text()
    if (rawBody.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'The webhook is too large' }, { status: 413 })
    }

    const outcome = await handleGatewayWebhook(dbConnectionSource, rawBody, request.headers, {
      provider,
      ownerScope: 'tenant',
      // The route serves the two environments of one connection of one
      // company: a row of another company is not even read.
      connectionIds: [
        tenantConnectionId(connectionId, 'sandbox'),
        tenantConnectionId(connectionId, 'live'),
      ],
    })

    switch (outcome.kind) {
      case 'invalid_signature':
      case 'not_found':
        // The same answer for a payment that does not exist and for a wrong
        // signature: a party that knows a reference of the provider must not
        // be able to learn that the payment belongs to PosPay.
        return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
      case 'unconfigured':
        return NextResponse.json(
          { error: 'Payment provider not configured' },
          { status: 503 },
        )
      case 'gateway_error':
        return NextResponse.json(
          { error: 'The payment provider could not be reached' },
          { status: 502 },
        )
      default:
        return NextResponse.json({ status: outcome.kind })
    }
  } catch (error) {
    logError('api/payments/webhook', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
