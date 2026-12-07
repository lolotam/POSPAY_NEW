import { testConnection } from '../test-connection'
import type {
  GatewayConnection,
  GatewayFetch,
  GatewayHttpResponse,
  GatewayProvider,
} from '../types'

/**
 * The read-only test of a connection.
 *
 * The test asks the provider one question that costs nothing. What each
 * status means is decided per provider: a status that one provider uses to
 * say "your key is good" (a charge that does not exist, a payment that does
 * not exist) is a refusal for another one.
 *
 * No test ever reaches the network: the client of the connector is injected.
 */

/** The key of Tap of the sandbox. */
const TAP_SANDBOX_KEY = 'sk_test_fake_key_for_the_tests_only'

/** The key of Tap of the live environment. */
const TAP_LIVE_KEY = 'sk_live_fake_key_for_the_tests_only'

/** The key of MyFatoorah. */
const API_KEY = 'fake_api_key_for_the_tests_only'

/** The secret of the webhook. */
const WEBHOOK_SECRET = 'fake_webhook_secret_for_the_tests_only'

/** The connection of one provider. */
function connectionOf(provider: GatewayProvider): GatewayConnection {
  return {
    id: 'tenant:33333333-3333-4333-8333-333333333333:sandbox',
    ownerScope: 'tenant',
    tenantId: '11111111-1111-4111-8111-111111111111',
    provider,
    mode: 'sandbox',
    baseCurrency: 'KWD',
    credentials: {
      apiKey: provider === 'tap' ? TAP_SANDBOX_KEY : API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    },
  }
}

/** A client that answers with one status and one body. */
function respondWith(status: number, body: unknown = {}): GatewayFetch {
  return (async () =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }) as GatewayHttpResponse) as GatewayFetch
}

/** The status MyFatoorah answers with when the key is good. */
const MYFATOORAH_OK_BODY = { IsSuccess: true, Data: { InvoiceId: 1 } }

describe('the test of a connection', () => {
  describe('MyFatoorah', () => {
    it.each([
      [200, MYFATOORAH_OK_BODY, 'accepted'],
      [400, { IsSuccess: false }, 'rejected'],
      [401, {}, 'rejected'],
      [403, {}, 'rejected'],
      [404, {}, 'rejected'],
      [422, { IsSuccess: false }, 'rejected'],
      [408, {}, 'not_verified'],
      [429, {}, 'not_verified'],
      [500, {}, 'not_verified'],
      [503, {}, 'not_verified'],
    ])(
      'answers %i with %s',
      async (status: number, body: unknown, expected: string) => {
        const result = await testConnection(
          connectionOf('myfatoorah'),
          respondWith(status as number, body),
        )
        expect(result.outcome).toBe(expected)
      },
    )

    it('says that the credentials were not verified when the body says nothing', async () => {
      const result = await testConnection(connectionOf('myfatoorah'), respondWith(200, {}))
      expect(result.outcome).toBe('not_verified')
    })

    it('says that the credentials were refused when the body names a failure', async () => {
      const result = await testConnection(
        connectionOf('myfatoorah'),
        respondWith(200, { IsSuccess: false }),
      )
      expect(result.outcome).toBe('rejected')
    })

    it('never returns the body of the provider', async () => {
      const result = await testConnection(
        connectionOf('myfatoorah'),
        respondWith(200, { IsSuccess: true, secret_echo: WEBHOOK_SECRET }),
      )
      expect(JSON.stringify(result)).not.toContain(WEBHOOK_SECRET)
      expect(JSON.stringify(result)).not.toContain(API_KEY)
    })
  })

  describe('Tap', () => {
    it.each([
      [200, 'accepted'],
      [400, 'accepted'],
      [404, 'accepted'],
      [401, 'rejected'],
      [403, 'rejected'],
      [408, 'not_verified'],
      [429, 'not_verified'],
      [500, 'not_verified'],
    ])('answers %i with %s', async (status: number, expected: string) => {
      const result = await testConnection(connectionOf('tap'), respondWith(status))
      expect(result.outcome).toBe(expected)
    })

    it('refuses a key of the wrong environment without asking the provider', async () => {
      const connection = connectionOf('tap')
      connection.credentials.apiKey = TAP_LIVE_KEY

      let called = false
      const fetchImpl: GatewayFetch = (async () => {
        called = true
        return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' } as GatewayHttpResponse
      }) as GatewayFetch

      const result = await testConnection(connection, fetchImpl)
      expect(result.outcome).toBe('rejected')
      expect(called).toBe(false)
    })
  })

  describe('UPayments', () => {
    it.each([
      [200, 'accepted'],
      [201, 'accepted'],
      [400, 'accepted'],
      [404, 'accepted'],
      [401, 'rejected'],
      [403, 'rejected'],
      [408, 'not_verified'],
      [429, 'not_verified'],
      [500, 'not_verified'],
    ])('answers %i with %s', async (status: number, expected: string) => {
      const result = await testConnection(connectionOf('upayments'), respondWith(status))
      expect(result.outcome).toBe(expected)
    })
  })

  it('says that the provider could not be reached', async () => {
    const fetchImpl: GatewayFetch = (async () => {
      throw new Error('the provider could not be reached')
    }) as unknown as GatewayFetch

    const result = await testConnection(connectionOf('myfatoorah'), fetchImpl)
    expect(result.outcome).toBe('not_verified')
    expect(result.status).toBeNull()
  })

  it('says that the provider could not be reached when the request was aborted', async () => {
    const fetchImpl: GatewayFetch = (async () => {
      const error = new Error('The operation was aborted')
      error.name = 'AbortError'
      throw error
    }) as unknown as GatewayFetch

    const result = await testConnection(connectionOf('myfatoorah'), fetchImpl)
    expect(result.outcome).toBe('not_verified')
  })

  it('gives every call a timeout, so a provider that hangs cannot hold the request', async () => {
    let signal: AbortSignal | undefined
    const fetchImpl: GatewayFetch = (async (_url: string, init?: { signal?: AbortSignal }) => {
      signal = init?.signal
      return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' } as GatewayHttpResponse
    }) as unknown as GatewayFetch

    await testConnection(connectionOf('myfatoorah'), fetchImpl)
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal?.aborted).toBe(false)
  })
})
