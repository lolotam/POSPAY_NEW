import crypto from 'node:crypto'
import {
  createUpaymentsGateway,
  mapUpaymentsResult,
  normalizeUpaymentsMobile,
  parseUpaymentsEvent,
  readUpaymentsMoment,
} from '../upayments'
import { toMinor } from '@/lib/money'
import { isProviderRejection } from '../types'
import type {
  GatewayConnection,
  GatewayFetch,
  GatewayHttpResponse,
  GatewayRequestInit,
} from '../types'
import chargeFixture from './fixtures/upayments/charge.json'
import paymentStatusFixture from './fixtures/upayments/payment-status.json'
import webhookFixture from './fixtures/upayments/webhook.json'

// The fixtures of this file are shaped from the payloads UPayments publishes
// in its own documentation, so a fixture can never drift into agreeing with
// our own mistakes:
// - Add a charge: https://developers.upayments.com/reference/addcharge
// - Check a payment status: https://developers.upayments.com/reference/checkpaymentstatus
// - The webhook: https://developers.upayments.com/reference/webhook
// - Validating an incoming webhook signature:
//   https://developers.upayments.com/reference/validating-incoming-webhook-signatures
//
// The keys are fake ones: no test ever reaches the provider.
const API_KEY = 'test_fake_upayments_api_key'
const SECRET_KEY = 'test_fake_upayments_secret_key'
const NOTIFICATION_URL = 'https://app.example/api/billing/webhook/upayments'
const NOW_MS = 1_700_000_000_000
const NOW_SECONDS = Math.floor(NOW_MS / 1000)
const TRACK_ID = '1234567890'
const ORDER_REF = 'PP-ORDER-1'
/**
 * The id of the order of the provider.
 *
 * UPayments names a transaction by an id of its own and echoes our own
 * reference in another field. The two are never the same thing.
 */
const PROVIDER_ORDER_ID = 'a1b2c3d4e5f6478890abcdef12345678'

const CONNECTION: GatewayConnection = {
  id: 'platform:upayments:sandbox',
  ownerScope: 'platform',
  tenantId: null,
  provider: 'upayments',
  mode: 'sandbox',
  // The account of the platform is in the Kuwaiti dinar: every invoice it
  // writes is in this currency.
  baseCurrency: 'KWD',
  credentials: { apiKey: API_KEY, webhookSecret: SECRET_KEY },
  webhookUrl: NOTIFICATION_URL,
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

/**
 * The signature of a webhook of UPayments, computed here from the string the
 * provider signs and not from the connector, so a change in the signed string
 * breaks this test.
 */
function signWebhook(
  rawBody: string,
  timestamp: string,
  notificationUrl = NOTIFICATION_URL,
  secret = SECRET_KEY,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(timestamp + 'POST' + notificationUrl + rawBody, 'utf8')
    .digest('base64')
}

/** The signature of an outgoing call, computed the same way. */
function signRequest(
  timestamp: string,
  method: string,
  apiPath: string,
  rawBody: string,
  secret = SECRET_KEY,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(timestamp + method + apiPath + rawBody, 'utf8')
    .digest('base64')
}

function checkoutRequest(overrides?: { amountMinor?: bigint; phone?: string }) {
  return {
    amountMinor: overrides?.amountMinor ?? BigInt(50000),
    currency: 'KWD',
    orderRef: ORDER_REF,
    customer: {
      name: 'Billing Owner',
      email: 'billing@example.com',
      ...(overrides?.phone ? { phone: overrides.phone } : {}),
    },
    callbackUrl: 'https://app.example/api/billing/return?orderRef=' + ORDER_REF,
    errorUrl: 'https://app.example/api/billing/return?orderRef=' + ORDER_REF + '&status=cancelled',
    language: 'EN' as const,
  }
}

describe('the UPayments connector (unit)', () => {
  describe('createCheckout', () => {
    it('sends the body the provider publishes: the order, the reference, the customer and the urls', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], recorded),
      )

      await gateway.createCheckout(checkoutRequest())

      expect(recorded).toHaveLength(1)
      expect(recorded[0].url).toBe('https://sandboxapi.upayments.com/api/v1/charge')
      expect(recorded[0].init?.method).toBe('POST')

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.order).toEqual({
        id: ORDER_REF,
        reference: ORDER_REF,
        description: 'PosPay yearly plan',
        currency: 'KWD',
        amount: 50,
      })
      expect(body.reference).toEqual({ id: ORDER_REF })
      expect(body.language).toBe('en')
      expect(body.customer).toEqual({
        uniqueId: ORDER_REF,
        name: 'Billing Owner',
        email: 'billing@example.com',
      })
      expect(body.returnUrl).toBe('https://app.example/api/billing/return?orderRef=' + ORDER_REF)
      expect(body.cancelUrl).toBe(
        'https://app.example/api/billing/return?orderRef=' + ORDER_REF + '&status=cancelled',
      )
      expect(body.notificationUrl).toBe(NOTIFICATION_URL)
      // The account of the platform is not a white-label one: the gateway of
      // the payment is never named.
      expect(body.paymentGateway).toBeUndefined()
    })

    it('signs every call it makes', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], recorded),
        { now: () => NOW_MS },
      )

      await gateway.createCheckout(checkoutRequest())

      const headers = recorded[0].init?.headers ?? {}
      expect(headers.Authorization).toBe('Bearer ' + API_KEY)
      expect(headers.Accept).toBe('application/json')
      expect(headers['Content-Type']).toBe('application/json')
      expect(headers['X-Timestamp']).toBe(String(NOW_SECONDS))
      // The provider signs the path of the call as it is written after
      // '/api/v1/': the prefix and the leading slash are not part of it.
      expect(headers['X-Signature']).toBe(
        signRequest(
          String(NOW_SECONDS),
          'POST',
          'charge',
          recorded[0].init?.body ?? '',
        ),
      )
    })

    it('signs a status query with the relative path and an empty body', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([paymentStatusFixture], recorded),
        { now: () => NOW_MS },
      )

      await gateway.fetchStatus(TRACK_ID)

      const headers = recorded[0].init?.headers ?? {}
      expect(recorded[0].url).toBe(
        'https://sandboxapi.upayments.com/api/v1/get-payment-status/' + TRACK_ID,
      )
      expect(headers['X-Signature']).toBe(
        signRequest(
          String(NOW_SECONDS),
          'GET',
          'get-payment-status/' + TRACK_ID,
          '',
        ),
      )
      // A GET carries no body, and the headers are the same ones anyway.
      expect(recorded[0].init?.body).toBeUndefined()
      expect(headers.Accept).toBe('application/json')
      expect(headers['Content-Type']).toBe('application/json')
    })

    test.each([
      [BigInt(50000), '50', BigInt(50000)],
      [BigInt(12345), '12.345', BigInt(12345)],
      [BigInt(5), '0.005', BigInt(5)],
    ])(
      'writes the minor units %s as the exact number %s',
      async (amountMinor, expected, exactMinor) => {
        const recorded: RecordedRequest[] = []
        const gateway = createUpaymentsGateway(
          CONNECTION,
          recordingFetch([chargeFixture], recorded),
        )

        await gateway.createCheckout(checkoutRequest({ amountMinor }))

        const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
        const order = body.order as Record<string, unknown>
        expect(typeof order.amount).toBe('number')
        expect(String(order.amount)).toBe(expected)
        // The number that goes over the wire is the exact money of the order.
        expect(toMinor(String(order.amount), 'KWD')).toBe(exactMinor)
      },
    )

    it('normalises the mobile of the customer to a plus and digits', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], recorded),
      )

      await gateway.createCheckout(checkoutRequest({ phone: '+965 5000 0001' }))

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect((body.customer as Record<string, unknown>).mobile).toBe('+96550000001')
    })

    it('leaves the mobile out when it cannot be read', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], recorded),
      )

      await gateway.createCheckout(checkoutRequest({ phone: 'not a number' }))

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect((body.customer as Record<string, unknown>).mobile).toBeUndefined()
    })

    it('writes the language of the page in small letters', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], recorded),
      )

      await gateway.createCheckout({
        ...checkoutRequest(),
        language: 'AR',
      })

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.language).toBe('ar')
    })

    it('answers with the link of the payment', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], []),
      )

      const checkout = await gateway.createCheckout(checkoutRequest())

      expect(checkout.redirectUrl).toBe(
        'https://sandbox.upayments.com/pay/charge-9c1f0b3a-4f2e-4a71-9d0e-2f6a5c8b1d34',
      )
      // The track id does not exist before the customer chooses a payment
      // method, so the row may carry none.
      expect(checkout.providerRef ?? null).toBeNull()
    })

    it('keeps the track id when the provider names one', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([{ ...chargeFixture, data: { ...(chargeFixture.data as object), track_id: TRACK_ID } }], []),
      )

      const checkout = await gateway.createCheckout(checkoutRequest())

      expect(checkout.providerRef).toBe(TRACK_ID)
    })

    test.each([
      ['data.link', { data: { link: 'https://sandbox.upayments.com/pay/chosen' } }],
      [
        'data.paymentUrl',
        { data: { paymentUrl: 'https://sandbox.upayments.com/pay/chosen' } },
      ],
      ['paymentUrl', { paymentUrl: 'https://sandbox.upayments.com/pay/chosen' }],
      ['payment_link', { payment_link: 'https://sandbox.upayments.com/pay/chosen' }],
    ])('answers with the link of the field %s', async (field, payload) => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([{ status: true, ...payload }], []),
      )

      const checkout = await gateway.createCheckout(checkoutRequest())

      expect(checkout.redirectUrl).toBe('https://sandbox.upayments.com/pay/chosen')
    })

    it('reads the answer of the provider when it comes with the status 201', async () => {
      const recorded: RecordedRequest[] = []
      const fetchImpl: GatewayFetch = async (url, init) => {
        recorded.push({ url, init })
        return jsonResponse(chargeFixture, 201)
      }
      const gateway = createUpaymentsGateway(CONNECTION, fetchImpl)

      const checkout = await gateway.createCheckout(checkoutRequest())

      expect(checkout.redirectUrl).toContain('/pay/')
    })

    it('fails when the provider answers without a link', async () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([{ status: true }], []))

      await expect(gateway.createCheckout(checkoutRequest())).rejects.toThrow(/payment link/i)
    })

    it('fails when the provider answers that it refused the request', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([{ status: false, message: 'refused' }], []),
      )

      await expect(gateway.createCheckout(checkoutRequest())).rejects.toThrow(/refused/i)
    })

    it('refuses an order reference that is longer than the provider accepts', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], []),
      )

      await expect(
        gateway.createCheckout({
          ...checkoutRequest(),
          orderRef: 'P'.repeat(36),
        }),
      ).rejects.toThrow(/reference/i)
    })
  })

  describe('the signature of a webhook', () => {
    const rawBody = JSON.stringify(webhookFixture)

    it('accepts a signed notification and reads its identity', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'X-Timestamp': String(NOW_SECONDS),
          'X-Signature': signWebhook(rawBody, String(NOW_SECONDS)),
        }),
      )

      expect(event).not.toBeNull()
      expect(event?.kind).toBe('payment')
      expect(event?.handled).toBe(true)
      expect(event?.providerRef).toBe(TRACK_ID)
      expect(event?.orderRef).toBe(ORDER_REF)
      // The whole body is signed, so the whole body is the signed data.
      expect(event?.signedData).toEqual(webhookFixture)
    })

    it('reads the headers whatever their case is', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'x-timestamp': String(NOW_SECONDS),
          'x-signature': signWebhook(rawBody, String(NOW_SECONDS)),
        }),
      )

      expect(event).not.toBeNull()
    })

    it('refuses a notification whose signature was computed with another secret', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'X-Timestamp': String(NOW_SECONDS),
          'X-Signature': signWebhook(rawBody, String(NOW_SECONDS), NOTIFICATION_URL, 'another_secret'),
        }),
      )

      expect(event).toBeNull()
    })

    it('refuses a notification with no signature header at all', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({ 'X-Timestamp': String(NOW_SECONDS) }),
      )

      expect(event).toBeNull()
    })

    it('refuses a notification with no timestamp at all', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({ 'X-Signature': signWebhook(rawBody, String(NOW_SECONDS)) }),
      )

      expect(event).toBeNull()
    })

    it('refuses a notification that was signed for another url', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'X-Timestamp': String(NOW_SECONDS),
          'X-Signature': signWebhook(
            rawBody,
            String(NOW_SECONDS),
            'https://other.example/api/billing/webhook/upayments',
          ),
        }),
      )

      expect(event).toBeNull()
    })

    test.each([
      ['stale', NOW_SECONDS - 301],
      ['from the future', NOW_SECONDS + 301],
    ])('refuses a %s notification', (_label, timestamp) => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'X-Timestamp': String(timestamp),
          'X-Signature': signWebhook(rawBody, String(timestamp)),
        }),
      )

      expect(event).toBeNull()
    })

    it('refuses a notification whose timestamp is not a number', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'X-Timestamp': 'not-a-number',
          'X-Signature': signWebhook(rawBody, 'not-a-number'),
        }),
      )

      expect(event).toBeNull()
    })

    it('refuses a notification whose signature has another length', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      // The signature of another length is never the signature of this
      // notification, and it is never compared byte by byte either.
      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'X-Timestamp': String(NOW_SECONDS),
          'X-Signature': signWebhook(rawBody, String(NOW_SECONDS)).slice(0, 20),
        }),
      )

      expect(event).toBeNull()
    })

    it('accepts a notification of a moment that is inside the window', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const timestamp = String(NOW_SECONDS - 299)
      const event = gateway.verifyWebhook(
        rawBody,
        headers({
          'X-Timestamp': timestamp,
          'X-Signature': signWebhook(rawBody, timestamp),
        }),
      )

      expect(event).not.toBeNull()
    })

    it('refuses a body that is not JSON', () => {
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        'not json',
        headers({
          'X-Timestamp': String(NOW_SECONDS),
          'X-Signature': signWebhook('not json', String(NOW_SECONDS)),
        }),
      )

      expect(event).toBeNull()
    })

    it('reads a refund as a refund', () => {
      const body = { ...(webhookFixture as Record<string, unknown>), result: 'REFUND' }
      const raw = JSON.stringify(body)
      const gateway = createUpaymentsGateway(CONNECTION, recordingFetch([], []), {
        now: () => NOW_MS,
      })

      const event = gateway.verifyWebhook(
        raw,
        headers({
          'X-Timestamp': String(NOW_SECONDS),
          'X-Signature': signWebhook(raw, String(NOW_SECONDS)),
        }),
      )

      expect(event?.kind).toBe('refund')
      expect(event?.providerRef).toBe(TRACK_ID)
    })
  })

  describe('the identity of an event', () => {
    it('reads the reference of the order and the track id of the payment', () => {
      const event = parseUpaymentsEvent(JSON.stringify(webhookFixture))

      expect(event?.kind).toBe('payment')
      expect(event?.handled).toBe(true)
      expect(event?.providerRef).toBe(TRACK_ID)
      expect(event?.orderRef).toBe(ORDER_REF)
    })

    it('reads our order reference from the field the provider echoes it in', () => {
      const event = parseUpaymentsEvent(
        JSON.stringify({
          track_id: TRACK_ID,
          order_id: PROVIDER_ORDER_ID,
          requested_order_id: ORDER_REF,
          result: 'CAPTURED',
        }),
      )

      expect(event?.orderRef).toBe(ORDER_REF)
    })

    it('never reads our order reference from the order id of the provider', () => {
      const event = parseUpaymentsEvent(
        JSON.stringify({
          track_id: TRACK_ID,
          order_id: ORDER_REF,
          result: 'CAPTURED',
        }),
      )

      // The id of the provider is its own number: a payment of another
      // merchant would carry ours by accident, and the row of another order
      // would be paid.
      expect(event?.orderRef).toBeNull()
    })

    it('falls back to the field of the merchant reference', () => {
      const event = parseUpaymentsEvent(
        JSON.stringify({
          track_id: TRACK_ID,
          order_id: PROVIDER_ORDER_ID,
          merchant_requested_order_id: ORDER_REF,
          result: 'CAPTURED',
        }),
      )

      expect(event?.orderRef).toBe(ORDER_REF)
    })

    it('refuses a body that carries no track id', () => {
      expect(parseUpaymentsEvent(JSON.stringify({ order_id: ORDER_REF }))).toBeNull()
      expect(parseUpaymentsEvent('not json')).toBeNull()
    })
  })

  describe('the mobile of the customer', () => {
    test.each([
      ['+965 5000 0001', '+96550000001'],
      ['+96550000001', '+96550000001'],
      ['0096550000001', '+96550000001'],
      ['00 965 5000 0001', '+96550000001'],
      ['50000001', '+96550000001'],
      ['5000 0001', '+96550000001'],
      ['not a number', null],
      ['', null],
      ['+', null],
      ['0445000001', null],
      ['+9655000000123456789', null],
      ['009', null],
    ])('turns %s into %s', (input, expected) => {
      expect(normalizeUpaymentsMobile(input)).toBe(expected)
    })

    it('leaves a number that carries no country code out of the body', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([chargeFixture], recorded),
      )

      await gateway.createCheckout(checkoutRequest({ phone: '0445000001' }))

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect((body.customer as Record<string, unknown>).mobile).toBeUndefined()
    })
  })

  describe('the moment of a transaction', () => {
    test.each([
      ['2024-11-20 10:30:00', '2024-11-20T07:30:00.000Z'],
      ['2024-11-20 10:30', '2024-11-20T07:30:00.000Z'],
      ['2024-11-20', '2024-11-19T21:00:00.000Z'],
      ['2024-11-20 10:30:00.123', '2024-11-20T07:30:00.123Z'],
      ['2024-11-20 10:30:00.123456', '2024-11-20T07:30:00.123Z'],
      ['2024-11-20T10:30:00.123456Z', '2024-11-20T10:30:00.123Z'],
      ['2024-11-20T10:30:00+03:00', '2024-11-20T07:30:00.000Z'],
    ])('reads %s as %s', (text, expected) => {
      expect(readUpaymentsMoment(text)?.toISOString()).toBe(expected)
    })

    test.each([
      ['not a moment'],
      ['20/11/2024'],
      ['2024-13-45 10:30:00'],
      [''],
      [null],
    ])('names no moment for %s', (text) => {
      expect(readUpaymentsMoment(text)).toBeNull()
    })
  })

  describe('the status of a payment', () => {
    test.each([
      ['CAPTURED', 'paid'],
      ['NOT CAPTURED', 'failed'],
      ['CANCELED', 'failed'],
      ['CANCELLED', 'failed'],
      ['FAILED', 'failed'],
      ['VOIDED', 'failed'],
      ['ERROR', 'failed'],
      ['REFUND', 'refunded'],
      ['AUTHORIZED', 'pending'],
      ['APPROVED', 'pending'],
      ['PENDING', 'pending'],
      ['SOMETHING_NEW', 'pending'],
      ['', 'pending'],
      [null, 'pending'],
    ] as Array<[string | null, string]>)(
      'the result %s maps to %s',
      (result, expected) => {
        expect(mapUpaymentsResult(result)).toBe(expected)
      },
    )
  })

  describe('fetchStatus', () => {
    it('reads a captured payment as paid, with the amount of the transaction', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([paymentStatusFixture], recorded),
      )

      const result = await gateway.fetchStatus(TRACK_ID)

      expect(recorded[0].url).toBe(
        'https://sandboxapi.upayments.com/api/v1/get-payment-status/' + TRACK_ID,
      )
      expect(recorded[0].init?.method).toBe('GET')
      expect(result.status).toBe('paid')
      expect(result.amount).toBe('50.000')
      expect(result.amountMinor).toBe(BigInt(50000))
      expect(result.currency).toBe('KWD')
      expect(result.baseCurrency).toBe('KWD')
      expect(result.providerRef).toBe(TRACK_ID)
      expect(result.orderRef).toBe(ORDER_REF)
    })

    test.each([
      ['50.000', '50.000', BigInt(50000)],
      ['12.345', '12.345', BigInt(12345)],
    ])(
      'writes the amount %s of the provider as %s',
      async (totalPrice, expected, exactMinor) => {
        const fixture = paymentStatusFixture as unknown as Record<string, unknown>
        const data = fixture.data as Record<string, unknown>
        const transaction = data.transaction as Record<string, unknown>
        const gateway = createUpaymentsGateway(
          CONNECTION,
          recordingFetch(
            [{ ...fixture, data: { ...data, transaction: { ...transaction, total_price: totalPrice } } }],
            [],
          ),
        )

        const result = await gateway.fetchStatus(TRACK_ID)

        expect(result.amount).toBe(expected)
        expect(result.amountMinor).toBe(exactMinor)
      },
    )

    it('reads the moment of the payment in the time of Kuwait', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([paymentStatusFixture], []),
      )

      const result = await gateway.fetchStatus(TRACK_ID)

      expect(result.paidAt?.toISOString()).toBe('2024-11-20T07:30:00.000Z')
    })

    it('names no currency when the provider names none', async () => {
      const fixture = paymentStatusFixture as unknown as Record<string, unknown>
      const data = fixture.data as Record<string, unknown>
      const transaction = data.transaction as Record<string, unknown>
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch(
          [{ ...fixture, data: { ...data, transaction: { ...transaction, currency_type: undefined } } }],
          [],
        ),
      )

      const result = await gateway.fetchStatus(TRACK_ID)

      expect(result.currency).toBeNull()
      expect(result.baseCurrency).toBe('KWD')
    })

    it('refuses a status answer that is not a success', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([{ status: false, message: 'transaction not found' }], []),
      )

      await expect(gateway.fetchStatus(TRACK_ID)).rejects.toThrow(/refused/i)
    })

    it('refuses a status answer that names no success at all, without calling it a rejection', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([{ message: 'Payment status', data: {} }], []),
      )

      // The provider answers with a success or with a refusal: an answer that
      // says neither is no answer at all. It is not a refusal the caller
      // could correct either: there is nothing in the request to change, so
      // the caller answers that the provider could not be reached.
      const failure = await gateway.fetchStatus(TRACK_ID).catch((error: unknown) => error)

      expect(String((failure as Error).message)).toMatch(/without saying whether it was accepted/i)
      expect(isProviderRejection(failure)).toBe(false)
    })

    it('refuses a status answer that names no order of ours', async () => {
      const fixture = paymentStatusFixture as unknown as Record<string, unknown>
      const data = fixture.data as Record<string, unknown>
      const transaction = data.transaction as Record<string, unknown>
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              ...fixture,
              data: {
                ...data,
                transaction: { ...transaction, merchant_requested_order_id: undefined },
              },
            },
          ],
          [],
        ),
      )

      // The reference of our order is never an empty text: a payment of
      // another order would pass the check of the pipeline.
      await expect(gateway.fetchStatus(TRACK_ID)).rejects.toThrow(/order reference/i)
    })

    it('refuses to call the provider without a secret key', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        { ...CONNECTION, credentials: { apiKey: API_KEY, webhookSecret: '' } },
        recordingFetch([paymentStatusFixture], recorded),
      )

      await expect(gateway.fetchStatus(TRACK_ID)).rejects.toThrow(/secret/i)
      expect(recorded).toHaveLength(0)
    })

    it('refuses to call the provider without an API key', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        { ...CONNECTION, credentials: { apiKey: '', webhookSecret: SECRET_KEY } },
        recordingFetch([paymentStatusFixture], recorded),
      )

      await expect(gateway.fetchStatus(TRACK_ID)).rejects.toThrow(/API key/i)
      expect(recorded).toHaveLength(0)
    })

    it('refuses to look a payment up by our own reference and calls nobody', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([paymentStatusFixture], recorded),
      )

      await expect(gateway.fetchStatus(ORDER_REF, 'orderRef')).rejects.toMatchObject({
        code: 'UNSUPPORTED_LOOKUP',
      })
      expect(recorded).toHaveLength(0)
    })
  })

  describe('the refund of a payment', () => {
    it('names the charge of the refund when the provider confirms it', async () => {
      const fixture = paymentStatusFixture as unknown as Record<string, unknown>
      const data = fixture.data as Record<string, unknown>
      const transaction = data.transaction as Record<string, unknown>
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch(
          [{ ...fixture, data: { ...data, transaction: { ...transaction, result: 'REFUND' } } }],
          [],
        ),
      )

      const reference = await gateway.resolveRefundReference?.(TRACK_ID)

      expect(reference).toEqual({
        providerRef: TRACK_ID,
        status: 'REFUND',
        amount: '50.000',
        currency: 'KWD',
        // The reference of our own order, confirmed by the provider: the
        // row of the charge is found by it when it carries no reference.
        orderRef: ORDER_REF,
      })
    })

    it('names no charge when the provider does not confirm a refund', async () => {
      const gateway = createUpaymentsGateway(
        CONNECTION,
        recordingFetch([paymentStatusFixture], []),
      )

      expect(await gateway.resolveRefundReference?.(TRACK_ID)).toBeNull()
    })
  })
})
