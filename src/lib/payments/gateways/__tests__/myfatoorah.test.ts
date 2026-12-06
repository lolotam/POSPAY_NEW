import crypto from 'node:crypto'
import {
  createMyfatoorahGateway,
  mapMyfatoorahStatus,
  normalizeMyfatoorahCurrency,
  parseMyfatoorahEvent,
} from '../myfatoorah'
import { toMinor } from '@/lib/money'
import type {
  GatewayConnection,
  GatewayFetch,
  GatewayHttpResponse,
  GatewayRequestInit,
} from '../types'

// The fixtures of this file are the payloads MyFatoorah publishes in its own
// documentation, so a fixture can never drift into agreeing with our own mistakes:
// - SendPayment: https://docs.myfatoorah.com/docs/send-payment
// - GetPaymentStatus: https://docs.myfatoorah.com/docs/get-payment-status
// - Webhook V2: https://docs.myfatoorah.com/docs/webhook-v2
// - Payment Status Data Model: .../webhook-v2-payment-status-data-model
// - Refund Data Model: .../webhook-v2-refund-data-model
// - Dispute Data Model: .../webhook-v2-dispute-data-model

const API_KEY = 'test_fake_key'
const WEBHOOK_SECRET = 'test_fake_secret'

const CONNECTION: GatewayConnection = {
  id: 'platform:myfatoorah',
  ownerScope: 'platform',
  tenantId: null,
  provider: 'myfatoorah',
  mode: 'test',
  // The account of the platform is in the Kuwaiti dinar: every invoice it
  // writes is in this currency.
  baseCurrency: 'KWD',
  credentials: { apiKey: API_KEY, webhookSecret: WEBHOOK_SECRET },
}

/** An account of the provider that is in another currency. */
const CONNECTION_IN_BHD: GatewayConnection = {
  ...CONNECTION,
  baseCurrency: 'BHD',
}

/** The field order MyFatoorah publishes for a payment status change. */
const PAYMENT_EVENT_FIELDS = [
  'Invoice.Id',
  'Invoice.Status',
  'Transaction.Status',
  'Transaction.PaymentId',
  'Invoice.ExternalIdentifier',
]

/** The field order MyFatoorah publishes for a refund status change. */
const REFUND_EVENT_FIELDS = [
  'Refund.Id',
  'Refund.Status',
  'Amount.ValueInBaseCurrency',
  'ReferencedInvoice.Id',
]

/** The field order MyFatoorah publishes for a dispute status change. */
const DISPUTE_EVENT_FIELDS = [
  'Dispute.DisputeTransactionId',
  'Dispute.Status',
  'Invoice.Id',
  'Invoice.Status',
  'Transaction.Status',
  'Transaction.PaymentId',
  'Invoice.ExternalIdentifier',
]

function valueAtPath(root: unknown, path: string): unknown {
  let current: unknown = root
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

/**
 * The signature, computed here from the provider's published field order and
 * not from the connector, so a change in the canonical string breaks this test.
 */
function signEvent(payload: unknown, fields: readonly string[], secret = WEBHOOK_SECRET): string {
  const data = valueAtPath(payload, 'Data') as Record<string, unknown>
  const canonical = fields
    .map((field) => {
      const value = valueAtPath(data, field)
      if (value === null || value === undefined) return field + '='
      return field + '=' + String(value)
    })
    .join(',')
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('base64')
}

/** The payment status event of the documentation, with our order reference in it. */
function paymentEventPayload(overrides?: {
  invoiceId?: string
  invoiceStatus?: string
  transactionStatus?: string
  orderRef?: string
}): unknown {
  const orderRef = overrides?.orderRef ?? 'PP-ORDER-1'
  return {
    Event: {
      Code: 1,
      Name: 'PAYMENT_STATUS_CHANGED',
      CountryIsoCode: 'KWT',
      CreationDate: '2026-10-29T20:11:10.3670000Z',
      Reference: 'WH-1137282',
    },
    Data: {
      Invoice: {
        Id: overrides?.invoiceId ?? '7323798',
        Status: overrides?.invoiceStatus ?? 'PAID',
        Reference: '2026008310',
        CreationDate: '2026-10-29T20:11:07.7495486Z',
        ExpirationDate: '2027-03-28T20:11:07.7495486Z',
        UserDefinedField: '',
        ExternalIdentifier: orderRef,
        MetaData: null,
      },
      Transaction: {
        Id: '166166',
        Status: overrides?.transactionStatus ?? 'SUCCESS',
        PaymentMethod: 'VISA/MASTER',
        PaymentId: '07077323798392274173',
      },
      Customer: {
        Name: 'Anonymous',
        Email: '',
        CustomerIdentifier: orderRef,
      },
      Amount: {
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '10',
        ServiceCharge: '0.1',
        ServiceChargeVAT: '0.015',
        ReceivableAmount: '0',
        DisplayCurrency: 'KWD',
        ValueInDisplayCurrency: '10',
        PayCurrency: 'KWD',
        ValueInPayCurrency: '10',
      },
    },
  }
}

/** The refund status event of the documentation. */
function refundEventPayload(overrides?: {
  refundStatus?: string
  orderRef?: string
}): unknown {
  return {
    Event: {
      Code: 2,
      Name: 'REFUND_STATUS_CHANGED',
      CountryIsoCode: 'KWT',
      CreationDate: '2025-05-13T06:06:19.000Z',
      Reference: 'WH-128044',
    },
    Data: {
      Refund: {
        Id: '111147',
        Reference: '2025000058',
        Status: overrides?.refundStatus ?? 'REFUNDED',
        InvoiceId: '5620292',
        CreationDate: '2025-05-13T06:06:19.247Z',
        RefundDate: '2025-05-13T06:06:20.2019805Z',
        RRN: '513306098825',
        Comment: '',
        VendorComment: 'Supplier Refund',
      },
      Amount: {
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '30',
      },
      ReferencedInvoice: {
        Id: '5620277',
        Reference: '2025042457',
        ExternalIdentifier: overrides?.orderRef ?? 'PP-ORDER-1',
        PaymentMethod: 'VISA/MASTER',
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '64.32',
        RemainingValueInBaseCurrency: '34.32',
      },
    },
  }
}

/** The dispute status event of the documentation. */
function disputeEventPayload(overrides?: { disputeStatus?: string; orderRef?: string }): unknown {
  const orderRef = overrides?.orderRef ?? 'PP-ORDER-1'
  return {
    Event: {
      Code: 6,
      Name: 'DISPUTE_STATUS_CHANGED',
      CountryIsoCode: 'KWT',
      CreationDate: '2025-07-08T11:48:50.4330000Z',
      Reference: 'WH-290725',
    },
    Data: {
      Dispute: {
        Type: 'CHARGEBACK',
        Status: overrides?.disputeStatus ?? 'PENDING',
        CreatedDate: '2025-07-08T11:48:50.4005403Z',
        ChargeBackType: 'General',
        Reason: 'CreditNotProcessed',
        DisputeTransactionId: 112,
        InvoiceTransactionId: 2825348,
      },
      Invoice: {
        Id: '5897264',
        Status: 'PAID',
        Reference: '2025059298',
        CreationDate: '2025-07-08T11:46:12.12Z',
        ExternalIdentifier: orderRef,
      },
      Transaction: {
        Id: '203009',
        Status: 'SUCCESS',
        PaymentMethod: 'VISA/MASTER',
        PaymentId: '07075897264282534874',
      },
      Amount: {
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '64.32',
      },
    },
  }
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

function headers(values: Record<string, string>) {
  const map = new Map(Object.entries(values))
  return { get: (name: string) => map.get(name) ?? null }
}

describe('MyFatoorah connector (unit)', () => {
  describe('SendPayment', () => {
    it('sends the body the provider publishes: a numeric amount, LNK, ItemName and the urls', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [{ Data: { InvoiceId: 300034, InvoiceURL: 'https://pay.example/inv-123' } }],
          recorded,
        ),
      )

      await gateway.createCheckout({
        amountMinor: BigInt(50000),
        currency: 'KWD',
        orderRef: 'PP-ORDER-1',
        customer: { name: 'Billing Owner', email: 'billing@example.com' },
        callbackUrl: 'https://app.example/api/billing/return?orderRef=PP-ORDER-1',
        errorUrl: 'https://app.example/api/billing/return?orderRef=PP-ORDER-1&status=cancelled',
        language: 'AR',
      })

      expect(recorded).toHaveLength(1)
      expect(recorded[0].url).toBe('https://apitest.myfatoorah.com/v2/SendPayment')
      expect(recorded[0].init?.method).toBe('POST')
      expect(recorded[0].init?.headers?.Authorization).toBe('Bearer ' + API_KEY)

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.InvoiceValue).toBe(50)
      // The currency of the invoice is the base currency of the account: the
      // display currency is never named, or the invoice could be shown in a
      // currency it is not in.
      expect(body.DisplayCurrencyIso).toBeUndefined()
      expect(body.NotificationOption).toBe('LNK')
      expect(body.CustomerName).toBe('Billing Owner')
      expect(body.CustomerReference).toBe('PP-ORDER-1')
      expect(body.Language).toBe('AR')
      expect(body.CallBackUrl).toBe(
        'https://app.example/api/billing/return?orderRef=PP-ORDER-1',
      )
      expect(body.ErrorUrl).toBe(
        'https://app.example/api/billing/return?orderRef=PP-ORDER-1&status=cancelled',
      )

      const items = body.InvoiceItems as Array<Record<string, unknown>>
      expect(items).toHaveLength(1)
      expect(items[0].ItemName).toBe('Subscription plan')
      expect(items[0].Quantity).toBe(1)
      expect(items[0].UnitPrice).toBe(50)
    })

    test.each([
      [BigInt(50000), '50', BigInt(50000)],
      [BigInt(12345), '12.345', BigInt(12345)],
      [BigInt(5), '0.005', BigInt(5)],
      [BigInt(1000000), '1000', BigInt(1000000)],
    ])(
      'writes the minor units %s as the exact number %s',
      async (amountMinor, expected, exactMinor) => {
        const recorded: RecordedRequest[] = []
        const gateway = createMyfatoorahGateway(
          CONNECTION,
          recordingFetch(
            [{ Data: { InvoiceId: 300034, InvoiceURL: 'https://pay.example/inv-123' } }],
            recorded,
          ),
        )

        await gateway.createCheckout({
          amountMinor,
          currency: 'KWD',
          orderRef: 'PP-ORDER-1',
          customer: { name: 'Billing Owner', email: 'billing@example.com' },
          callbackUrl: 'https://app.example/api/billing/return',
          errorUrl: 'https://app.example/api/billing/return',
          language: 'EN',
        })

        const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
        expect(typeof body.InvoiceValue).toBe('number')
        expect(String(body.InvoiceValue)).toBe(expected)
        // The number that goes over the wire is the exact money of the order.
        expect(toMinor(String(body.InvoiceValue), 'KWD')).toBe(exactMinor)
      },
    )

    it('accepts the numeric invoice id of the provider and keeps it as text', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [{ Data: { InvoiceId: 300034, InvoiceURL: 'https://pay.example/inv-123' } }],
          [],
        ),
      )

      const checkout = await gateway.createCheckout({
        amountMinor: BigInt(50000),
        currency: 'KWD',
        orderRef: 'PP-ORDER-1',
        customer: { name: 'Billing Owner', email: 'billing@example.com' },
        callbackUrl: 'https://app.example/api/billing/return',
        errorUrl: 'https://app.example/api/billing/return',
        language: 'EN',
      })

      expect(checkout.providerRef).toBe('300034')
      expect(typeof checkout.providerRef).toBe('string')
    })

    it('fails when the provider refuses the request', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [{ IsSuccess: false, Message: 'InvoiceValue is not valid' }],
          [],
        ),
      )

      await expect(
        gateway.createCheckout({
          amountMinor: BigInt(50000),
          currency: 'KWD',
          orderRef: 'PP-ORDER-1',
          customer: { name: 'Billing Owner', email: 'billing@example.com' },
          callbackUrl: 'https://app.example/api/billing/return',
          errorUrl: 'https://app.example/api/billing/return',
          language: 'EN',
        }),
      ).rejects.toThrow(/refused the request/i)
    })

    it('leaves a mobile number out when the provider would refuse it', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [{ Data: { InvoiceId: 300034, InvoiceURL: 'https://pay.example/inv-123' } }],
          recorded,
        ),
      )

      await gateway.createCheckout({
        amountMinor: BigInt(50000),
        currency: 'KWD',
        orderRef: 'PP-ORDER-1',
        customer: {
          name: 'Billing Owner',
          email: 'billing@example.com',
          phone: '+96550000001',
        },
        callbackUrl: 'https://app.example/api/billing/return',
        errorUrl: 'https://app.example/api/billing/return',
        language: 'EN',
      })

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.CustomerMobile).toBeUndefined()
    })

    it('fails when the provider answers without an invoice url', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch([{ Data: { InvoiceId: 300034 } }], []),
      )

      await expect(
        gateway.createCheckout({
          amountMinor: BigInt(50000),
          currency: 'KWD',
          orderRef: 'PP-ORDER-1',
          customer: { name: 'Billing Owner', email: 'billing@example.com' },
          callbackUrl: 'https://app.example/api/billing/return',
          errorUrl: 'https://app.example/api/billing/return',
          language: 'EN',
        }),
      ).rejects.toThrow(/invoice url/i)
    })
  })

  describe('webhook signature', () => {
    it('accepts the payment event of the documentation, whose code is a number', () => {
      const payload = paymentEventPayload()
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ 'MyFatoorah-Signature': signEvent(payload, PAYMENT_EVENT_FIELDS) }),
      )

      expect(event).not.toBeNull()
      expect(event?.eventCode).toBe('PAYMENT_STATUS_CHANGED')
      expect(event?.orderRef).toBe('PP-ORDER-1')
      expect(event?.providerRef).toBe('7323798')
      expect(event?.currency).toBe('KWD')
      expect(event?.amount).toBe('10')
    })

    it('accepts the refund event of the documentation and reads ONLY its signed referenced invoice', () => {
      const payload = refundEventPayload()
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ 'MyFatoorah-Signature': signEvent(payload, REFUND_EVENT_FIELDS) }),
      )

      expect(event).not.toBeNull()
      expect(event?.eventCode).toBe('REFUND_STATUS_CHANGED')
      expect(event?.providerRef).toBe('5620277')
      // ReferencedInvoice.ExternalIdentifier is unsigned for REFUND_STATUS_CHANGED.
      expect(event?.orderRef).toBeNull()
      expect(event?.refundId).toBe('111147')
      expect(event?.refundStatus).toBe('REFUNDED')
    })

    it('accepts the dispute event of the documentation and reads its signed invoice id', () => {
      const payload = disputeEventPayload()
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ 'MyFatoorah-Signature': signEvent(payload, DISPUTE_EVENT_FIELDS) }),
      )

      expect(event).not.toBeNull()
      expect(event?.eventCode).toBe('DISPUTE_STATUS_CHANGED')
      expect(event?.providerRef).toBe('5897264')
      expect(event?.disputeId).toBe('112')
      expect(event?.disputeStatus).toBe('PENDING')
      expect(event?.orderRef).toBe('PP-ORDER-1')
      // Amount and currency are unsigned on DISPUTE_STATUS_CHANGED.
      expect(event?.amount).toBeNull()
      expect(event?.refundAmount).toBeNull()
      expect(event?.currency).toBeNull()
      expect(event?.signedData).toEqual({
        Dispute: {
          DisputeTransactionId: 112,
          Status: 'PENDING',
        },
        Invoice: {
          Id: '5897264',
          Status: 'PAID',
          ExternalIdentifier: 'PP-ORDER-1',
        },
        Transaction: {
          Status: 'SUCCESS',
          PaymentId: '07075897264282534874',
        },
      })
    })

    it('drops unsigned BaseCurrency on REFUND_STATUS_CHANGED and keeps only signed fields in signedData', () => {
      const payload = refundEventPayload() as {
        Data: {
          Amount: { BaseCurrency: string; ValueInBaseCurrency: string }
          ReferencedInvoice: { BaseCurrency: string; Id: string }
        }
      }
      payload.Data.Amount.BaseCurrency = 'USD'
      payload.Data.ReferencedInvoice.BaseCurrency = 'USD'
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({ 'MyFatoorah-Signature': signEvent(payload, REFUND_EVENT_FIELDS) }),
      )

      expect(event).not.toBeNull()
      expect(event?.currency).toBeNull()
      expect(event?.refundAmount).toBe('30')
      expect(event?.signedData).toEqual({
        Refund: {
          Id: '111147',
          Status: 'REFUNDED',
        },
        Amount: {
          ValueInBaseCurrency: '30',
        },
        ReferencedInvoice: {
          Id: '5620277',
        },
      })
      expect(JSON.stringify(event?.signedData)).not.toContain('USD')
    })

    it('ignores unsigned Refund.InvoiceId and ReferencedInvoice.ExternalIdentifier on refund peek', () => {
      const payload = {
        Event: { Code: 2, Name: 'REFUND_STATUS_CHANGED' },
        Data: {
          Refund: { Id: 999, Status: 'REFUNDED', InvoiceId: 'unsigned-inv-B' },
          Amount: { BaseCurrency: 'KWD', ValueInBaseCurrency: '10' },
          ReferencedInvoice: { Id: '', ExternalIdentifier: 'PP-B' },
          CustomerReference: 'PP-B',
        },
      }
      const peek = parseMyfatoorahEvent(JSON.stringify(payload))
      expect(peek?.providerRef).toBeNull()
      expect(peek?.orderRef).toBeNull()
    })

    it('refuses a payload whose signature was computed with another secret', () => {
      const payload = paymentEventPayload()
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      const event = gateway.verifyWebhook(
        JSON.stringify(payload),
        headers({
          'MyFatoorah-Signature': signEvent(payload, PAYMENT_EVENT_FIELDS, 'another_secret'),
        }),
      )

      expect(event).toBeNull()
    })

    it('refuses a payload that was changed after it was signed', () => {
      const payload = paymentEventPayload()
      const signature = signEvent(payload, PAYMENT_EVENT_FIELDS)
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      const tampered = paymentEventPayload({ invoiceStatus: 'PENDING' })
      const event = gateway.verifyWebhook(
        JSON.stringify(tampered),
        headers({ 'MyFatoorah-Signature': signature }),
      )

      expect(event).toBeNull()
    })

    it('refuses a payload with no signature header at all', () => {
      const payload = paymentEventPayload()
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      expect(gateway.verifyWebhook(JSON.stringify(payload), headers({}))).toBeNull()
    })

    it('refuses a body that is not JSON', () => {
      const gateway = createMyfatoorahGateway(CONNECTION, recordingFetch([], []))

      expect(
        gateway.verifyWebhook('not json', headers({ 'MyFatoorah-Signature': 'anything' })),
      ).toBeNull()
    })
  })

  describe('the identity of an event', () => {
    it('reads the numeric event code of the documentation', () => {
      expect(parseMyfatoorahEvent(JSON.stringify(paymentEventPayload()))?.eventCode).toBe(
        'PAYMENT_STATUS_CHANGED',
      )
      expect(parseMyfatoorahEvent(JSON.stringify(refundEventPayload()))?.eventCode).toBe(
        'REFUND_STATUS_CHANGED',
      )
      expect(parseMyfatoorahEvent(JSON.stringify(disputeEventPayload()))?.eventCode).toBe(
        'DISPUTE_STATUS_CHANGED',
      )
    })

    it('marks the events that carry no payment of ours as unhandled', () => {
      const balance = {
        Event: { Code: 3, Name: 'BALANCE_TRANSFERRED' },
        Data: { Amount: { ValueInBaseCurrency: '10' } },
      }

      const peek = parseMyfatoorahEvent(JSON.stringify(balance))
      expect(peek?.eventCode).toBe('BALANCE_TRANSFERRED')
      expect(peek?.handled).toBe(false)

      expect(parseMyfatoorahEvent(JSON.stringify(paymentEventPayload()))?.handled).toBe(true)
      expect(parseMyfatoorahEvent(JSON.stringify(refundEventPayload()))?.handled).toBe(true)
      expect(parseMyfatoorahEvent(JSON.stringify(disputeEventPayload()))?.handled).toBe(true)
    })

    it('refuses a body without an event code', () => {
      expect(parseMyfatoorahEvent(JSON.stringify({ Data: {} }))).toBeNull()
    })
  })

  describe('status mapping', () => {
    test.each([
      ['Paid', 'paid'],
      ['PAID', 'paid'],
      ['Pending', 'pending'],
      ['PENDING', 'pending'],
      ['Canceled', 'failed'],
      ['Cancelled', 'failed'],
      ['Expired', 'failed'],
      ['', 'pending'],
      [null, 'pending'],
    ] as Array<[string | null, string]>)(
      'the invoice status %s maps to %s',
      (invoiceStatus, expected) => {
        expect(mapMyfatoorahStatus(invoiceStatus)).toBe(expected)
      },
    )
  })

  describe('fetchStatus', () => {
    it('reads a paid invoice as paid, with the exact amount and currency', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 915102,
                InvoiceStatus: 'Paid',
                InvoiceReference: '2021005465',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceDisplayValue: '50.000 KD',
                InvoiceTransactions: [
                  {
                    TransactionStatus: 'Succss',
                    PaidCurrency: 'KD',
                    Currency: 'KD',
                  },
                ],
              },
            },
          ],
          recorded,
        ),
      )

      const result = await gateway.fetchStatus('915102')

      expect(recorded[0].url).toBe('https://apitest.myfatoorah.com/v2/GetPaymentStatus')
      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.Key).toBe('915102')
      expect(body.KeyType).toBe('InvoiceId')

      expect(result.status).toBe('paid')
      expect(result.amountMinor).toBe(BigInt(50000))
      expect(result.amount).toBe('50')
      expect(result.currency).toBe('KWD')
      expect(result.baseCurrency).toBe('KWD')
      expect(result.providerRef).toBe('915102')
      expect(result.orderRef).toBe('PP-ORDER-1')
    })

    it('reads the amount of the invoice, never the display text that carries the currency', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 0.51,
                InvoiceDisplayValue: '0.510 KD',
                InvoiceTransactions: [
                  {
                    TransactionStatus: 'Succss',
                    PaidCurrency: 'KD',
                    Currency: 'KD',
                  },
                ],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')

      expect(result.status).toBe('paid')
      expect(result.amountMinor).toBe(BigInt(510))
      expect(result.amount).toBe('0.51')
      expect(result.currency).toBe('KWD')
    })

    it('keeps the third decimal of a KWD amount', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 12.345,
                InvoiceDisplayValue: '12.345 KD',
                InvoiceTransactions: [
                  {
                    TransactionStatus: 'Succss',
                    PaidCurrency: 'KD',
                    Currency: 'KD',
                  },
                ],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')
      expect(result.amountMinor).toBe(BigInt(12345))
      expect(result.amount).toBe('12.345')
    })

    it('reads the currency of the invoice, never the currency the customer paid in', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceDisplayValue: '50.000 KD',
                InvoiceTransactions: [
                  {
                    TransactionStatus: 'Succss',
                    // The card settled in another currency; the invoice is in KD.
                    PaidCurrency: 'USD',
                    Currency: 'KD',
                  },
                ],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')
      expect(result.currency).toBe('KWD')
    })

    it('reads a pending invoice with a failed attempt as pending', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Pending',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceDisplayValue: '50.000 KD',
                InvoiceTransactions: [
                  {
                    TransactionStatus: 'Failed',
                    PaidCurrency: 'KD',
                    Currency: 'KD',
                  },
                ],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')
      expect(result.status).toBe('pending')
      expect(result.amountMinor).toBe(BigInt(50000))
    })

    it('never takes the currency of a transaction for the currency of the invoice', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Pending',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                // The invoice names no currency of its own: the currency of the
                // transaction is the currency of the attempt, not of the invoice.
                InvoiceTransactions: [
                  { TransactionStatus: 'Succss', PaidCurrency: 'KD', Currency: 'KD' },
                ],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')
      expect(result.status).toBe('pending')
      // The invoice names no currency, so the currency of the invoice is the
      // base currency of the account: the currency of the attempt is never it.
      expect(result.currency).toBe('KWD')
      expect(result.baseCurrency).toBe('KWD')
      expect(result.amountMinor).toBe(BigInt(50000))
      // The amount of the invoice is still read: it is the value that is compared.
      expect(result.amount).toBe('50')
    })

    it('never takes the currency of the display value for the currency of the invoice', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION_IN_BHD,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                // The invoice is 50 of the currency of the account, and it is
                // shown in another currency: the two are never read together.
                InvoiceValue: 50,
                InvoiceDisplayValue: '50.000 KWD',
                InvoiceTransactions: [],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')
      expect(result.baseCurrency).toBe('BHD')
      expect(result.currency).toBe('BHD')
      expect(result.amountMinor).toBe(BigInt(50000))
      expect(result.amount).toBe('50')
    })

    it('names the currency of the invoice when the provider names it', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                Currency: 'KWD',
                InvoiceTransactions: [],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')
      expect(result.currency).toBe('KWD')
      expect(result.baseCurrency).toBe('KWD')
    })

    it('asks the provider by our own reference when the invoice id is not known', async () => {
      const recorded: RecordedRequest[] = []
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceDisplayValue: '50.000 KD',
              },
            },
          ],
          recorded,
        ),
      )

      await gateway.fetchStatus('PP-ORDER-1', 'CustomerReference')

      const body = JSON.parse(recorded[0].init?.body ?? '{}') as Record<string, unknown>
      expect(body.Key).toBe('PP-ORDER-1')
      expect(body.KeyType).toBe('CustomerReference')
    })

    it('reads the moment the money arrived from the transaction of the invoice', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceTransactions: [
                  {
                    TransactionStatus: 'Succss',
                    TransactionDate: '2026-10-29T20:11:07.7495486Z',
                  },
                ],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')

      expect(result.paidAt?.toISOString()).toBe('2026-10-29T20:11:07.749Z')
    })

    it('ignores InProgress and Failed attempts and picks the earliest successful transaction date', async () => {
      const earliestSuccess = '2026-10-29T10:00:00.000Z'
      const laterSuccess = '2026-10-29T11:00:00.000Z'
      const inProgress = '2026-10-29T12:00:00.000Z'
      const failed = '2026-10-29T13:00:00.000Z'

      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceTransactions: [
                  { TransactionStatus: 'InProgress', TransactionDate: inProgress },
                  { TransactionStatus: 'Failed', TransactionDate: failed },
                  { TransactionStatus: 'Paid', TransactionDate: laterSuccess },
                  { TransactionStatus: 'Succss', TransactionDate: earliestSuccess },
                ],
              },
            },
          ],
          [],
        ),
      )

      const result = await gateway.fetchStatus('300034')

      expect(result.paidAt?.toISOString()).toBe(earliestSuccess)
    })

    it('falls back to the check time when only InProgress or Failed attempts have dates', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceTransactions: [
                  { TransactionStatus: 'InProgress', TransactionDate: '2026-10-29T12:00:00.000Z' },
                  { TransactionStatus: 'Failed', TransactionDate: '2026-10-29T13:00:00.000Z' },
                  { TransactionStatus: 'Succss' },
                ],
              },
            },
          ],
          [],
        ),
      )

      const before = Date.now()
      const result = await gateway.fetchStatus('300034')
      const after = Date.now()

      expect(result.paidAt).not.toBeNull()
      expect(result.paidAt!.getTime()).toBeGreaterThanOrEqual(before)
      expect(result.paidAt!.getTime()).toBeLessThanOrEqual(after)
    })

    it('falls back to the moment of the check when the provider names no time', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch(
          [
            {
              Data: {
                InvoiceId: 300034,
                InvoiceStatus: 'Paid',
                CustomerReference: 'PP-ORDER-1',
                InvoiceValue: 50,
                InvoiceTransactions: [],
              },
            },
          ],
          [],
        ),
      )

      const before = Date.now()
      const result = await gateway.fetchStatus('300034')
      const after = Date.now()

      // The moment the invoice was opened is never used: an invoice may sit
      // open for days.
      expect(result.paidAt).not.toBeNull()
      expect(result.paidAt!.getTime()).toBeGreaterThanOrEqual(before)
      expect(result.paidAt!.getTime()).toBeLessThanOrEqual(after)
    })

    it('fails when the provider answers without an amount', async () => {
      const gateway = createMyfatoorahGateway(
        CONNECTION,
        recordingFetch([{ Data: { InvoiceId: 300034, InvoiceStatus: 'Paid' } }], []),
      )

      await expect(gateway.fetchStatus('300034')).rejects.toThrow(/without an amount/i)
    })
  })

  describe('the currencies of the provider', () => {
    it('reads the short code of the Kuwaiti dinar as KWD', () => {
      expect(normalizeMyfatoorahCurrency('KD')).toBe('KWD')
      expect(normalizeMyfatoorahCurrency('kd')).toBe('KWD')
      expect(normalizeMyfatoorahCurrency('KWD')).toBe('KWD')
      expect(normalizeMyfatoorahCurrency('USD')).toBe('USD')
      expect(normalizeMyfatoorahCurrency('')).toBeNull()
    })
  })
})
