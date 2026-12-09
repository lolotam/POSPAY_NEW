import crypto from 'node:crypto'
import {
  createTapGateway,
  mapTapStatus,
  parseTapEvent,
} from '../tap'
import { toMinor } from '@/lib/money'
import type {
  GatewayConnection,
  GatewayFetch,
  GatewayHttpResponse,
  GatewayRequestInit,
} from '../types'
import createChargeFixture from './fixtures/tap/create-charge.json'
import chargeCapturedFixture from './fixtures/tap/charge-captured.json'
import chargeInitiatedFixture from './fixtures/tap/charge-initiated.json'
import chargeDeclinedFixture from './fixtures/tap/charge-declined.json'
import webhookChargeFixture from './fixtures/tap/webhook-charge.json'
import webhookRefundFixture from './fixtures/tap/webhook-refund.json'

// The fixtures of this file are the payloads Tap publishes in its own
// documentation, so a fixture can never drift into agreeing with our own
// mistakes:
// - Create a charge: https://developers.tap.company/reference/create-a-charge
// - Retrieve a charge: https://developers.tap.company/reference/retrieve-a-charges
// - Charges and their statuses: https://developers.tap.company/reference/charges
// - Webhook and its signature: https://developers.tap.company/docs/webhook

// The key is a fake one: no test ever reaches the provider.
const API_KEY = 'sk_test_fake_key_for_the_tests_only'
const CHARGE_ID = 'chg_9BC7BDB6F8B4A8B'

const CONNECTION: GatewayConnection = {
  id: 'platform:tap:sandbox',
  ownerScope: 'platform',
  tenantId: null,
  provider: 'tap',
  mode: 'sandbox',
  // The account of the platform is in the Kuwaiti dinar: every charge it
  // writes is in this currency.
  baseCurrency: 'KWD',
  credentials: { apiKey: API_KEY, webhookSecret: API_KEY },
}

/** The number of decimals a currency uses in the signature of Tap. */
function decimalsOf(currency: string): number {
  return currency === 'KWD' ? 3 : 2
}

/**
 * The amount as Tap signs it: written at the decimals of the currency.
 *
 * The body of the provider carries `50`, and the signature carries `50.000`.
 */
function padAmount(amount: string, currency: string): string {
  const decimals = decimalsOf(currency)
  const [whole, fraction = ''] = amount.split('.')
  return whole + '.' + fraction.padEnd(decimals, '0')
}

/**
 * The signature, computed here from the field order the provider publishes and
 * not from the connector, so a change in the canonical string breaks this test.
 */
function signTapPayload(
  fields: {
    id: string
    amount: string
    currency: string
    gatewayReference: string
    paymentReference: string
    status: string
    created: string
  },
  secret = API_KEY,
): string {
  const canonical =
    'x_id' +
    fields.id +
    'x_amount' +
    fields.amount +
    'x_currency' +
    fields.currency +
    'x_gateway_reference' +
    fields.gatewayReference +
    'x_payment_reference' +
    fields.paymentReference +
    'x_status' +
    fields.status +
    'x_created' +
    fields.created
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
}

/** The signature of a payload of the documentation. */
function signPayload(payload: Record<string, unknown>, secret = API_KEY): string {
  const reference = (payload.reference ?? {}) as Record<string, unknown>
  const transaction = (payload.transaction ?? {}) as Record<string, unknown>
  const created = transaction.created ?? payload.created ?? ''
  return signTapPayload(
    {
      id: String(payload.id),
      amount: padAmount(String(payload.amount), String(payload.currency)),
      currency: String(payload.currency),
      gatewayReference: typeof reference.gateway === 'string' ? reference.gateway : '',
      paymentReference: typeof reference.payment === 'string' ? reference.payment : '',
      status: String(payload.status),
      created: String(created),
    },
    secret,
  )
}

function jsonResponse(payload: unknown, status = 200): GatewayHttpResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }
}

interface RecordedRequest {
  url: string
  init?: GatewayRequestInit
}

function recordingFetch(
  responses: unknown[],
  recorded: RecordedRequest[],
): GatewayFetch {
  let index = 0
  return async (url, init) => {
    recorded.push({ url, init })
    const payload = responses[Math.min(index, responses.length - 1)]
    index += 1
    return jsonResponse(payload)
  }
}

/** The headers of a webhook, looked up the way a server looks them up. */
function headers(values: Record<string, string>) {
  const map = new Map(Object.entries(values).map(([name, value]) => [name.toLowerCase(), value]))
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null }
}

function checkoutRequest(overrides?: { amountMinor?: bigint }) {
  return {
    amountMinor: overrides?.amountMinor ?? BigInt(50000),
    currency: 'KWD',
    orderRef: 'PP-ORDER-1',
    customer: { name: 'Billing Owner', email: 'billing@example.com' },
    callbackUrl: 'https://app.example/api/billing/return?orderRef=PP-ORDER-1',
    errorUrl: 'https://app.example/api/billing/return?orderRef=PP-ORDER-1&status=cancelled',
    webhookUrl: 'https://app.example/api/billing/webhook/tap',
    language: 'EN' as const,
  }
}

describe('the Tap connector (unit)', () => {
  describe('createCheckout', () => {
    it('sends the body the provider publishes: the amount, the source, our reference and the urls', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([createChargeFixture], recorded),
      )

      await gateway.createCheckout(checkoutRequest())

      expect(recorded).toHaveLength(1)
      expect(recorded[0].url).toBe('https://api.tap.company/v2/charges')
      expect(recorded[0].init?.method).toBe('POST')
      expect(recorded[0].init?.headers?.Authorization).toBe('Bearer ' + API_KEY)

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.amount).toBe(50)
      expect(body.currency).toBe('KWD')
      expect(body.source).toEqual({ id: 'src_all' })
      expect(body.reference).toEqual({ order: 'PP-ORDER-1' })
      expect(body.customer).toEqual({
        first_name: 'Billing Owner',
        email: 'billing@example.com',
      })
      expect(body.redirect).toEqual({
        url: 'https://app.example/api/billing/return?orderRef=PP-ORDER-1',
      })
      expect(body.post).toEqual({ url: 'https://app.example/api/billing/webhook/tap' })
      expect(body.metadata).toEqual({ order_ref: 'PP-ORDER-1' })
    })

    test.each([
      [BigInt(50000), '50', BigInt(50000)],
      [BigInt(12345), '12.345', BigInt(12345)],
      [BigInt(5), '0.005', BigInt(5)],
    ])(
      'writes the minor units %s as the exact number %s',
      async (amountMinor, expected, exactMinor) => {
        const recorded: RecordedRequest[] = []
        const gateway = createTapGateway(
          CONNECTION,
          recordingFetch([createChargeFixture], recorded),
        )

        await gateway.createCheckout(checkoutRequest({ amountMinor }))

        const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
        expect(typeof body.amount).toBe('number')
        expect(String(body.amount)).toBe(expected)
        // The number that goes over the wire is the exact money of the order.
        expect(toMinor(String(body.amount), 'KWD')).toBe(exactMinor)
      },
    )

    it('sends the phone of the customer only when there is one', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([createChargeFixture], recorded),
      )

      await gateway.createCheckout({
        ...checkoutRequest(),
        customer: {
          name: 'Billing Owner',
          email: 'billing@example.com',
          phone: '+96550000001',
        },
      })

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.customer).toEqual({
        first_name: 'Billing Owner',
        email: 'billing@example.com',
        phone: { number: '+96550000001' },
      })
    })

    it('answers with the id of the charge and the url of the payment', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([createChargeFixture], []),
      )

      const checkout = await gateway.createCheckout(checkoutRequest())

      expect(checkout.providerRef).toBe(CHARGE_ID)
      expect(checkout.redirectUrl).toBe('https://tap.company/pay/chg_9BC7BDB6F8B4A8B')
      expect(checkout.currency).toBe('KWD')
    })

    it('fails when the provider answers without an id', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([{ object: 'charge', transaction: { url: 'https://tap.company/pay/x' } }], []),
      )

      await expect(gateway.createCheckout(checkoutRequest())).rejects.toThrow(/charge id/i)
    })

    it('fails when the provider answers without the url of the payment', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([{ id: CHARGE_ID, object: 'charge' }], []),
      )

      await expect(gateway.createCheckout(checkoutRequest())).rejects.toThrow(/payment url/i)
    })

    it('refuses a checkout of a company whose webhook url cannot be built', async () => {
      // A company pays with its own account: its webhook is the route of that
      // company, and never the route of the platform. A company whose webhook
      // url cannot be built has no webhook at all.
      const recorded: RecordedRequest[] = []
      const gateway = createTapGateway(
        { ...CONNECTION, ownerScope: 'tenant', webhookUrl: '' },
        recordingFetch([createChargeFixture], recorded),
      )

      await expect(
        gateway.createCheckout({ ...checkoutRequest(), webhookUrl: '' }),
      ).rejects.toThrow(/webhook url/i)
      expect(recorded).toHaveLength(0)
    })

    it('refuses a key that does not belong to the environment of the connection', () => {
      expect(() =>
        createTapGateway(
          { ...CONNECTION, credentials: { apiKey: 'sk_live_fake_key', webhookSecret: 'sk_live_fake_key' } },
          recordingFetch([], []),
        ),
      ).toThrow(/does not belong to the sandbox environment/i)
    })
  })

  describe('the signature of a webhook', () => {
    it('accepts the charge of the documentation and reads its identity', () => {
      const payload = webhookChargeFixture as unknown as Record<string, unknown>
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signPayload(payload) }),
      )

      expect(event).not.toBeNull()
      expect(event?.kind).toBe('payment')
      expect(event?.handled).toBe(true)
      expect(event?.eventCode).toBe('charge')
      expect(event?.providerRef).toBe(CHARGE_ID)
      expect(event?.orderRef).toBe('PP-ORDER-1')
      expect(event?.currency).toBe('KWD')
      // The amount is written at the decimals of the currency.
      expect(event?.amount).toBe('50.000')
    })

    it('keeps only the signed fields in the signed data', () => {
      const payload = webhookChargeFixture as unknown as Record<string, unknown>
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signPayload(payload) }),
      )

      expect(event?.signedData).toEqual({
        id: CHARGE_ID,
        amount: '50.000',
        currency: 'KWD',
        status: 'CAPTURED',
        created: '1730000000000',
        reference: { gateway: 'gw_3S2D1F', payment: 'pay_9KJ8H2' },
      })
      // The order reference is not signed, so it is never in the signed data.
      expect(JSON.stringify(event?.signedData)).not.toContain('PP-ORDER-1')
    })

    it('reads the header whatever its name says', () => {
      const payload = webhookChargeFixture as unknown as Record<string, unknown>
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ HashString: signPayload(payload) }),
      )

      expect(event).not.toBeNull()
    })

    it('refuses a payload whose signature was computed with another secret', () => {
      const payload = webhookChargeFixture as unknown as Record<string, unknown>
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signPayload(payload, 'another_secret') }),
      )

      expect(event).toBeNull()
    })

    it('refuses a payload whose amount was signed with the wrong padding', () => {
      const payload = webhookChargeFixture as unknown as Record<string, unknown>
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      // The signature of an amount that was not padded to the decimals of the
      // currency: `50` instead of `50.000`.
      const signature = signTapPayload({
        id: CHARGE_ID,
        amount: '50',
        currency: 'KWD',
        gatewayReference: 'gw_3S2D1F',
        paymentReference: 'pay_9KJ8H2',
        status: 'CAPTURED',
        created: '1730000000000',
      })

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signature }),
      )

      expect(event).toBeNull()
    })

    it('refuses a payload that was changed after it was signed', () => {
      const payload = webhookChargeFixture as unknown as Record<string, unknown>
      const signature = signPayload(payload)
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      const tampered = { ...payload, status: 'FAILED' }
      const event = gateway.verifyWebhook(
        JSON.stringify(tampered),
        headers({ hashstring: signature }),
      )

      expect(event).toBeNull()
    })

    it('refuses a payload with no signature header at all', () => {
      const payload = webhookChargeFixture as unknown as Record<string, unknown>
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      expect(gateway.verifyWebhook(JSON.stringify(payload), headers({}))).toBeNull()
    })

    it('refuses a body that is not JSON', () => {
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      expect(
        gateway.verifyWebhook('not json', headers({ hashstring: 'anything' })),
      ).toBeNull()
    })

    it('accepts a signature computed with the moment of the transaction at the root of the payload', () => {
      // The provider publishes the moment of the transaction in the
      // transaction and at the root of the payload, and the two are not
      // always the same value. Both are tried, so a payload that is signed
      // with the root is never refused.
      const payload = {
        ...(webhookChargeFixture as unknown as Record<string, unknown>),
        created: '1730000000000',
        transaction: { created: '1730000099999' },
      }

      const signature = signTapPayload({
        id: CHARGE_ID,
        amount: '50.000',
        currency: 'KWD',
        gatewayReference: 'gw_3S2D1F',
        paymentReference: 'pay_9KJ8H2',
        status: 'CAPTURED',
        // The root of the payload, and not the transaction.
        created: '1730000000000',
      })

      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))
      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signature }),
      )

      expect(event).not.toBeNull()
      expect(event?.signedData?.created).toBe('1730000000000')
    })

    it('signs the amount at the decimals of the currency of the event', () => {
      // The amount of a dollar is signed as '50.00' and the amount of a
      // dinar as '50.000'. The currency of the event decides, never the
      // currency of the account.
      const payload = {
        ...(webhookChargeFixture as unknown as Record<string, unknown>),
        currency: 'USD',
        amount: 50,
      }

      const signature = signTapPayload({
        id: CHARGE_ID,
        amount: '50.00',
        currency: 'USD',
        gatewayReference: 'gw_3S2D1F',
        paymentReference: 'pay_9KJ8H2',
        status: 'CAPTURED',
        created: '1730000000000',
      })

      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))
      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signature }),
      )

      expect(event).not.toBeNull()
      expect(event?.currency).toBe('USD')
      expect(event?.amount).toBe('50.00')
    })

    it('reads a currency that is written in small letters as the currency it names', () => {
      const payload = {
        ...(webhookChargeFixture as unknown as Record<string, unknown>),
        currency: 'kwd',
      }

      const signature = signTapPayload({
        id: CHARGE_ID,
        amount: '50.000',
        currency: 'KWD',
        gatewayReference: 'gw_3S2D1F',
        paymentReference: 'pay_9KJ8H2',
        status: 'CAPTURED',
        created: '1730000000000',
      })

      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))
      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signature }),
      )

      expect(event).not.toBeNull()
      expect(event?.currency).toBe('KWD')
    })

    it('verifies a refund and reads it as a refund of a payment of ours', () => {
      const payload = webhookRefundFixture as unknown as Record<string, unknown>
      const gateway = createTapGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ hashstring: signPayload(payload) }),
      )

      expect(event).not.toBeNull()
      expect(event?.kind).toBe('refund')
      expect(event?.handled).toBe(true)
      expect(event?.eventCode).toBe('refund')
      expect(event?.refundId).toBe('rfd_4M7N2P')
      expect(event?.refundStatus).toBe('REFUNDED')
      expect(event?.refundAmount).toBe('50.000')
    })
  })

  describe('the identity of an event', () => {
    it('reads the object of the payload of Tap', () => {
      const charge = parseTapEvent(
        JSON.stringify(webhookChargeFixture as unknown as Record<string, unknown>),
      )
      expect(charge?.kind).toBe('payment')
      expect(charge?.handled).toBe(true)
      expect(charge?.providerRef).toBe(CHARGE_ID)
      expect(charge?.orderRef).toBe('PP-ORDER-1')

      const refund = parseTapEvent(
        JSON.stringify(webhookRefundFixture as unknown as Record<string, unknown>),
      )
      expect(refund?.kind).toBe('refund')
      expect(refund?.handled).toBe(true)
    })

    it('refuses a body without an object', () => {
      expect(parseTapEvent(JSON.stringify({ id: CHARGE_ID }))).toBeNull()
      expect(parseTapEvent('not json')).toBeNull()
    })
  })

  describe('the status of a charge', () => {
    test.each([
      ['CAPTURED', 'paid'],
      ['INITIATED', 'pending'],
      ['ABANDONED', 'failed'],
      ['CANCELLED', 'failed'],
      ['FAILED', 'failed'],
      ['DECLINED', 'failed'],
      ['RESTRICTED', 'failed'],
      ['VOID', 'failed'],
      ['TIMEDOUT', 'failed'],
      ['UNKNOWN', 'failed'],
      ['SOMETHING_NEW', 'pending'],
      ['', 'pending'],
      [null, 'pending'],
    ] as Array<[string | null, string]>)(
      'the status %s maps to %s',
      (chargeStatus, expected) => {
        expect(mapTapStatus(chargeStatus)).toBe(expected)
      },
    )
  })

  describe('resolveRefundReference', () => {
    it('reads the charge the refund belongs to from the provider', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              id: 'rfd_4M7N2P',
              object: 'refund',
              charge_id: CHARGE_ID,
              status: 'REFUNDED',
              amount: 50,
              currency: 'KWD',
            },
          ],
          recorded,
        ),
      )

      const reference = await gateway.resolveRefundReference?.('rfd_4M7N2P')

      expect(recorded[0].url).toBe('https://api.tap.company/v2/refunds/rfd_4M7N2P')
      expect(recorded[0].init?.method).toBe('GET')
      expect(recorded[0].init?.headers?.Authorization).toBe('Bearer ' + API_KEY)
      expect(reference).toEqual({
        providerRef: CHARGE_ID,
        status: 'REFUNDED',
        amount: '50.000',
        currency: 'KWD',
      })
    })

    it('names no charge when the provider answers without one', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([{ id: 'rfd_4M7N2P', object: 'refund' }], []),
      )

      expect(await gateway.resolveRefundReference?.('rfd_4M7N2P')).toBeNull()
    })

    it('fails when the provider refuses the refund', async () => {
      const gateway = createTapGateway(CONNECTION, async () => ({
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => '',
      }))

      await expect(gateway.resolveRefundReference?.('rfd_unknown')).rejects.toThrow(/status 404/i)
    })
  })

  describe('fetchStatus', () => {
    it('reads a captured charge as paid, with the amount at the decimals of the currency', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([chargeCapturedFixture], recorded),
      )

      const result = await gateway.fetchStatus(CHARGE_ID)

      expect(recorded[0].url).toBe('https://api.tap.company/v2/charges/' + CHARGE_ID)
      expect(recorded[0].init?.method).toBe('GET')
      expect(result.status).toBe('paid')
      expect(result.amount).toBe('50.000')
      expect(result.amountMinor).toBe(BigInt(50000))
      expect(result.currency).toBe('KWD')
      expect(result.baseCurrency).toBe('KWD')
      expect(result.providerRef).toBe(CHARGE_ID)
      expect(result.orderRef).toBe('PP-ORDER-1')
    })

    it('reads the moment the money arrived from the capture of the charge', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([chargeCapturedFixture], []),
      )

      const result = await gateway.fetchStatus(CHARGE_ID)

      expect(result.paidAt?.toISOString()).toBe(new Date(1730000060000).toISOString())
    })

    it('writes the amount of the provider at the decimals of the currency', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch(
          [{ ...(chargeCapturedFixture as object), amount: 1 }],
          [],
        ),
      )

      const result = await gateway.fetchStatus(CHARGE_ID)
      expect(result.amount).toBe('1.000')
    })

    it('reads a charge that is still open as pending', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([chargeInitiatedFixture], []),
      )

      const result = await gateway.fetchStatus(CHARGE_ID)

      expect(result.status).toBe('pending')
      expect(result.paidAt).toBeNull()
    })

    it('reads a declined charge as failed', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([chargeDeclinedFixture], []),
      )

      const result = await gateway.fetchStatus(CHARGE_ID)
      expect(result.status).toBe('failed')
    })

    it('refuses to look a payment up by our own reference and calls nobody', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([chargeCapturedFixture], recorded),
      )

      await expect(gateway.fetchStatus('PP-ORDER-1', 'orderRef')).rejects.toMatchObject({
        code: 'UNSUPPORTED_LOOKUP',
      })
      expect(recorded).toHaveLength(0)
    })

    it('names no currency when the provider names none', async () => {
      // The currency of the account is never put in the place of the
      // currency the provider names: a charge whose currency cannot be read
      // is never a charge of the currency of the plan.
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch(
          [{ ...(chargeCapturedFixture as object), currency: undefined }],
          [],
        ),
      )

      const result = await gateway.fetchStatus(CHARGE_ID)
      expect(result.currency).toBeNull()
      expect(result.baseCurrency).toBe('KWD')
    })

    it('fails when the provider answers without an amount', async () => {
      const gateway = createTapGateway(
        CONNECTION,
        recordingFetch([{ id: CHARGE_ID, status: 'CAPTURED', currency: 'KWD' }], []),
      )

      await expect(gateway.fetchStatus(CHARGE_ID)).rejects.toThrow(/without an amount/i)
    })
  })
})
