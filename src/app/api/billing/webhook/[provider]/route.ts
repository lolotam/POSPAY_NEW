import { NextRequest, NextResponse } from 'next/server'
import {
  envWebhookConnectionSource,
  platformConnectionIds,
  platformWebhookConfigured,
} from '@/lib/payments/gateways/connections'
import { handleGatewayWebhook } from '@/lib/payments/gateways/webhook'
import { isGatewayProvider } from '@/lib/payments/gateways/types'
import { logError } from '@/lib/ai/error-logger'

// POST /api/billing/webhook/[provider] - the payment provider calls this.
//
// It is called by the provider's servers, not by the customer's browser. The route
// hands the raw body to the pipeline, which resolves the connection of the transaction
// the event belongs to and verifies the signature with that connection's secret. This
// route is the platform one, so it only accepts the rows the platform owns.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  try {
    const { provider } = await params

    if (!isGatewayProvider(provider)) {
      return NextResponse.json({ error: 'Unknown payment provider' }, { status: 404 })
    }

    // Without a webhook secret no signature can be verified, so refuse before
    // reading the body. Verified refund/dispute events can still be flagged
    // when the secret exists even if the API key or base currency is missing.
    //
    // The question is asked of every environment: a payment of the sandbox
    // keeps arriving after the platform moved to the live environment.
    if (!platformWebhookConfigured(provider)) {
      logError(
        'api/billing/webhook',
        new Error('The payment provider ' + provider + ' is not configured'),
      )
      return NextResponse.json({ error: 'Payment provider not configured' }, { status: 503 })
    }

    const rawBody = await request.text()
    const outcome = await handleGatewayWebhook(envWebhookConnectionSource, rawBody, request.headers, {
      provider,
      ownerScope: 'platform',
      // The route of the platform serves the platform connections only, so the
      // rows of every other connection are not even read.
      connectionIds: platformConnectionIds(provider),
    })

    switch (outcome.kind) {
      case 'invalid_signature':
      case 'not_found':
        // The same answer for an invoice that does not exist and for a wrong
        // signature. A party that knows an invoice number of the provider must
        // not be able to learn that the invoice belongs to PosPay.
        // The reason is written to the log of the server, never to the answer.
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
    logError('api/billing/webhook', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
