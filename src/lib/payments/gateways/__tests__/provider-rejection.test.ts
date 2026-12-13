import { createMyfatoorahGateway } from '../myfatoorah'
import { createTapGateway } from '../tap'
import { createUpaymentsGateway, readUpaymentsSessionFromLink } from '../upayments'
import {
  isProviderRejection,
  PROVIDER_REFERENCE_NOT_FOUND_CODE,
  PROVIDER_REJECTED_CODE,
  type GatewayCheckoutRequest,
  type GatewayConnection,
  type GatewayFetch,
  type GatewayHttpResponse,
} from '../types'
import { providerFailureAnswer } from '../provider-failure'

/**
 * QA-059: a provider that refuses a call was reached.
 *
 * Only the HTTP boundary of the provider is replaced: the connectors are the
 * real ones, built from a connection with fake keys.
 */

const ORDER_REF = 'PP-ORDER-1'

function checkoutRequest(): GatewayCheckoutRequest {
  return {
    amountMinor: BigInt(50000),
    currency: 'KWD',
    orderRef: ORDER_REF,
    customer: { name: 'Walk-in Customer', email: 'customer@example.com' },
    callbackUrl: 'https://app.example/pay/' + ORDER_REF,
    errorUrl: 'https://app.example/pay/' + ORDER_REF + '?status=cancelled',
    webhookUrl: 'https://app.example/api/billing/webhook/tap',
    language: 'EN',
  }
}

function connection(provider: GatewayConnection['provider']): GatewayConnection {
  const apiKey =
    provider === 'tap' ? 'sk_test_fake_key_for_the_tests_only' : 'fake_api_key_for_the_tests_only'
  return {
    id: 'platform:' + provider + ':sandbox',
    ownerScope: 'platform',
    tenantId: null,
    provider,
    mode: 'sandbox',
    baseCurrency: 'KWD',
    credentials: { apiKey, webhookSecret: apiKey },
    webhookUrl: 'https://app.example/api/billing/webhook/' + provider,
  }
}

/** The reason the provider writes in its own words. */
const PROVIDER_REASON = JSON.stringify({
  errors: [{ code: '1105', description: 'customer email is required' }],
})

function refusingFetch(status: number, body: string): GatewayFetch {
  return async () =>
    ({
      ok: false,
      status,
      json: async () => JSON.parse(body),
      text: async () => body,
    }) as GatewayHttpResponse
}

function unreachableFetch(): GatewayFetch {
  return async () => {
    throw new Error('socket hang up')
  }
}

describe.each([
  ['tap', createTapGateway],
  ['upayments', createUpaymentsGateway],
  ['myfatoorah', createMyfatoorahGateway],
] as const)('the %s connector and a refusal of the provider', (provider, create) => {
  it('says that the provider refused, and keeps the code of the provider only', async () => {
    const gateway = create(connection(provider), refusingFetch(400, PROVIDER_REASON))

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(true)
    expect(failure).toMatchObject({
      name: 'GatewayError',
      status: 400,
      code: PROVIDER_REJECTED_CODE,
    })
    // The code of the provider is in the failure, so the log carries it. The
    // words the provider wrote beside it are not: a refusal may name the
    // customer of the payment, and the log of an error may be read by the
    // analysis of the product.
    expect(String((failure as Error).message)).toContain('1105')
    expect(String((failure as Error).message)).not.toContain('customer email is required')
  })

  it.each([
    [401, 'the keys of the integration'],
    [403, 'the rights of the integration'],
    [404, 'a payment the provider does not know'],
    [429, 'the quota of the provider'],
  ])('is not a refusal when the provider answers %i (%s)', async (status) => {
    const gateway = create(connection(provider), refusingFetch(status, PROVIDER_REASON))

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    // The caller has nothing to correct in the request: it is a fault of the
    // integration, and asking the member of the company to change a request
    // that was not refused would be wrong.
    expect(isProviderRejection(failure)).toBe(false)
    expect(failure).toMatchObject({ name: 'GatewayError', status })
    expect((failure as { code?: string }).code).toBeUndefined()
    // The code of the provider is still kept for the log.
    expect(String((failure as Error).message)).toContain('1105')
  })

  it('is not a refusal when the provider could not be reached', async () => {
    const gateway = create(connection(provider), unreachableFetch())

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(false)
    expect((failure as { status?: number }).status).toBeUndefined()
  })

  it('is not a refusal when the provider itself failed', async () => {
    const gateway = create(connection(provider), refusingFetch(500, 'upstream failure'))

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(false)
    expect(failure).toMatchObject({ status: 500 })
  })
})

describe('the classification of a failure of the provider', () => {
  it('is a fault of the integration when Tap answers that the key and the environment do not match', async () => {
    // Tap answers 400 with the code 1101 when the secret key and the
    // environment of the account do not match. That is a fault of the
    // connection of the company, not a request the member of the company can
    // correct: the caller is told that the provider could not be reached, so
    // nobody sends the same request again.
    const gateway = createTapGateway(
      connection('tap'),
      refusingFetch(400, JSON.stringify({ errors: [{ code: '1101' }] })),
    )

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(false)
    expect((failure as { code?: string }).code).toBeUndefined()
    expect(String((failure as Error).message)).toContain('1101')
  })

  it.each(['9999', '2108'])(
    'is a fault of the integration when Tap answers the code %s',
    async (code) => {
      // Tap answers 400 with the code 9999 when its own server failed, and
      // with the code 2108 when the account is not allowed to do what the
      // call asks. Neither is corrected by the request of the member of the
      // company, so the caller is told that the provider could not be
      // reached.
      const gateway = createTapGateway(
        connection('tap'),
        refusingFetch(400, JSON.stringify({ errors: [{ code }] })),
      )

      const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

      expect(isProviderRejection(failure)).toBe(false)
      expect((failure as { code?: string }).code).toBeUndefined()
      expect(providerFailureAnswer(failure).status).toBe(502)
    },
  )

  it('is a refusal of the request when Tap refuses the request itself', async () => {
    const gateway = createTapGateway(
      connection('tap'),
      refusingFetch(400, JSON.stringify({ errors: [{ code: '1105' }] })),
    )

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(true)
  })

  it('is a reference the provider does not know when a status query answers 404', async () => {
    // The reference of the payment is the one the caller gave: the provider
    // was reached and it does not know it. The answer is a 4xx, never "the
    // provider could not be reached".
    const gateway = createUpaymentsGateway(connection('upayments'), refusingFetch(404, '{}'))

    const failure = await gateway.fetchStatus('TRACK-1').catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(false)
    expect((failure as { code?: string }).code).toBe(PROVIDER_REFERENCE_NOT_FOUND_CODE)
    expect(providerFailureAnswer(failure)).toEqual({
      status: 404,
      body: {
        error: 'The payment provider does not know this payment',
        code: 'PAYMENT_NOT_FOUND',
      },
    })
  })

  it('is a fault of the integration when a checkout answers 404', async () => {
    // In a checkout the thing the provider does not know is the call itself:
    // the caller has nothing to correct.
    const gateway = createUpaymentsGateway(connection('upayments'), refusingFetch(404, '{}'))

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(providerFailureAnswer(failure).status).toBe(502)
  })
})

describe('the session of the payment of UPayments (review round 3, HIGH 1)', () => {
  it('is read out of the address of the checkout', () => {
    // The documented answer of UPayments puts the session in the address of
    // the checkout and nowhere else.
    expect(
      readUpaymentsSessionFromLink(
        'https://sandbox.upayments.com?session_id=20251442102206382544571760582281960955134864516',
      ),
    ).toBe('20251442102206382544571760582281960955134864516')
    expect(
      readUpaymentsSessionFromLink(
        'https://sandbox.upayments.com/merchant/?session_id=SESSION-1',
      ),
    ).toBe('SESSION-1')
  })

  it.each([
    ['a host that is not UPayments', 'https://pay.example.com/checkout?session_id=SESSION-1'],
    ['a host that only ends with the name of UPayments', 'https://upayments.com.example.net/?session_id=SESSION-1'],
    ['an address that is not https', 'http://sandbox.upayments.com?session_id=SESSION-1'],
    ['an address that is not an address', 'not an address'],
    ['an address with no session', 'https://sandbox.upayments.com/merchant/'],
  ])('is never read out of %s', (_why, link) => {
    expect(readUpaymentsSessionFromLink(link)).toBeNull()
  })
})

describe('the UPayments connector and a refusal inside a 200 answer', () => {
  it('says that the provider refused, and keeps its words out of the failure', async () => {
    const gateway = createUpaymentsGateway(
      connection('upayments'),
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ status: false, message: 'customer email is required' }),
          text: async () => '{}',
        }) as GatewayHttpResponse,
    )

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(true)
    expect(String((failure as Error).message)).toContain('refused')
    expect(String((failure as Error).message)).not.toContain('customer email is required')
  })

  it('is not a refusal when the answer says nothing about the request', async () => {
    // An answer that does not say whether the request was accepted is not an
    // answer anybody can use: it is a fault of the integration, and it is not
    // a refusal the caller could correct.
    const gateway = createUpaymentsGateway(
      connection('upayments'),
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ data: { link: 'https://pay.example/1' } }),
          text: async () => '{}',
        }) as GatewayHttpResponse,
    )

    const failure = await gateway.createCheckout(checkoutRequest()).catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(false)
    expect((failure as { code?: string }).code).toBeUndefined()
  })

  it('says that the provider refused a status query the same way it refuses a checkout', async () => {
    // The two calls of the connector classified the same answer differently:
    // a refusal of the status query was a fault, and a refusal of the
    // checkout was a refusal.
    const gateway = createUpaymentsGateway(
      connection('upayments'),
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ status: false, message: 'track id is unknown' }),
          text: async () => '{}',
        }) as GatewayHttpResponse,
    )

    const failure = await gateway.fetchStatus('TRACK-1').catch((error: unknown) => error)

    expect(isProviderRejection(failure)).toBe(true)
    expect(String((failure as Error).message)).not.toContain('track id is unknown')
  })
})
