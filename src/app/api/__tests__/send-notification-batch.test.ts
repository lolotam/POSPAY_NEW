/** @jest-environment node */
/**
 * A batch of messages can fail for one recipient and succeed for another.
 * The route answers 200 for the whole batch, so the result of each recipient
 * carries its own outcome, and the public fields of a failure never carry
 * the text of a provider or of an exception.
 *
 * The language of a message is the language of its recipient: the text that
 * reaches the provider is read here, at the boundary of the provider, and
 * not in a mock of the renderer. The provider of a text message is the
 * gateway of the company, and the provider of an email is the platform of
 * Resend: both are mocked at their own door, so the payload of every
 * destination is the payload the provider really receives.
 */

/** The marker of a provider text that must never reach a public field. */
const INTERNAL_MARKER = 'ECONNREFUSED 10.0.0.5:587 connect failed'

const mockSendSms = jest.fn()
const mockSendWithResend = jest.fn()
const mockSavedLocaleOfRecipient = jest.fn()

/** The platform of the emails is configured for this suite. */
process.env.RESEND_API_KEY = 'test-resend-key'

/** The template of the company: the sender reads it for every recipient. */
const TEMPLATE = {
  id: '33333333-3333-4333-8333-333333333333',
  tenantId: 'tenant-1',
  name: 'Greeting',
  channel: 'both',
  triggerEvent: null,
  isAutoTrigger: false,
  smsContent: 'Hello {{customer_first_name}} on {{current_date}}',
  emailSubject: 'Hello {{customer_first_name}} on {{current_date}}',
  emailBody: '<p>Hello {{customer_first_name}} on {{current_date}}</p>',
  isActive: true,
}

/** The moment of the batch: the clock of the sender is frozen on it. */
const NOW = new Date('2024-03-15T09:30:00.000Z')

jest.mock('@/lib/auth', () => ({
  // SEC-PERM-2: the routes load the session through authWithCompany.
  authWithCompany: (...args: unknown[]) => jest.requireMock('@/lib/auth').auth(...args),
  auth: jest.fn(async () => ({
    user: {
      id: 'user-1',
      tenantId: 'tenant-1',
      tenantName: 'Auto Care Center',
      role: 'owner',
    },
  })),
}))

jest.mock('@/lib/db', () => {
  const schema = jest.requireActual('@/lib/db/schema')
  const { notificationTemplates, smsSettings, notificationLogs, tenants } = schema

  const TENANT = {
    id: 'tenant-1',
    name: 'Auto Care Center',
    slug: 'auto-care',
    currency: 'KWD',
    phone: '+96550000000',
    email: 'info@example.com',
    address: 'Kuwait City',
    country: 'KW',
  }

  const SMS_SETTINGS = {
    id: 'sms-settings-1',
    tenantId: 'tenant-1',
    provider: 'generic_http',
    isEnabled: true,
    genericApiUrl: 'https://sms.example.test/send',
    genericMethod: 'POST',
    genericMessageParam: 'text',
    genericRecipientParam: 'to',
    genericStaticParams: [],
    dailyLimit: null,
    monthlyLimit: null,
    createdAt: new Date('2024-03-15T09:30:00.000Z'),
    updatedAt: new Date('2024-03-15T09:30:00.000Z'),
  }

  const rowsOf = (table: unknown): unknown[] => {
    if (table === notificationTemplates) return [TEMPLATE]
    if (table === smsSettings) return [SMS_SETTINGS]
    if (table === tenants) return [TENANT]
    // The counters of the limits of the day and of the month.
    if (table === notificationLogs) return [{ count: 0 }]
    return []
  }

  const select = () => {
    let rows: unknown[] = []
    const builder: Record<string, unknown> = {}
    builder.from = jest.fn((table: unknown) => {
      rows = rowsOf(table)
      return builder
    })
    builder.where = jest.fn(() => builder)
    builder.limit = jest.fn(() => builder)
    builder.orderBy = jest.fn(() => builder)
    builder.then = (
      resolve: (value: unknown[]) => unknown,
      reject: (reason: unknown) => unknown,
    ) => Promise.resolve(rows).then(resolve, reject)
    return builder
  }

  const insert = () => {
    const builder: Record<string, unknown> = {}
    builder.values = jest.fn(() => builder)
    builder.onConflictDoUpdate = jest.fn(() => builder)
    builder.returning = jest.fn(() => builder)
    builder.then = (
      resolve: (value: unknown[]) => unknown,
      reject: (reason: unknown) => unknown,
    ) => Promise.resolve([{ id: 'log-1' }]).then(resolve, reject)
    return builder
  }

  const update = () => {
    const builder: Record<string, unknown> = {}
    builder.set = jest.fn(() => builder)
    builder.where = jest.fn(() => builder)
    builder.then = (
      resolve: (value: unknown[]) => unknown,
      reject: (reason: unknown) => unknown,
    ) => Promise.resolve([]).then(resolve, reject)
    return builder
  }

  const query = {
    tenants: { findFirst: jest.fn(async () => TENANT) },
    customers: { findFirst: jest.fn(async () => ({ country: 'KW' })) },
  }

  const db = { select, insert, update, query }

  return {
    db,
    withTenant: jest.fn(async (session: object, cb: (db: unknown) => Promise<unknown>) => {
      // The scope of the request is loaded inside the transaction, exactly as
      // the real one does it, so the route sees a company scope.
      const { setRequestScope, COMPANY_SCOPE } = jest.requireActual('@/lib/branches/scope')
      setRequestScope(session, COMPANY_SCOPE)
      return cb(db)
    }),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// The provider of a text message is the gateway of the company.
jest.mock('@/lib/notifications/sms', () => ({
  sendSms: (...args: unknown[]) => mockSendSms(...args),
  testSmsConnection: jest.fn(),
}))

// The provider of an email is the platform of Resend.
jest.mock('@/lib/notifications/email/providers/resend', () => ({
  sendWithResend: (...args: unknown[]) => mockSendWithResend(...args),
  testResendConnection: jest.fn(),
}))

jest.mock('@/lib/notifications/recipient-locale', () => ({
  recipientReference: jest.fn(async () => ({ country: 'KW' })),
  savedLocaleOfRecipient: (...args: unknown[]) => mockSavedLocaleOfRecipient(...args),
  resolveRecipientLocale: jest.fn(({ saved }: { saved?: string | null }) => saved ?? 'ar'),
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/send-notification/route'

function request(body: unknown, contract: boolean): NextRequest {
  return new NextRequest('http://localhost/api/send-notification', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(contract ? { 'X-PosPay-Error-Contract': '1' } : {}),
    },
    body: JSON.stringify(body),
  })
}

/** True when the destination carries a text message. */
function isPhone(value: string): boolean {
  return !value.includes('@') && /\d/.test(value)
}

/** True when the destination carries an email. */
function isEmail(value: string): boolean {
  return value.includes('@')
}

const BATCH = {
  channel: 'sms',
  smsContent: 'Hello',
  recipients: [
    { contact: '+96550000001', name: 'First', type: 'customer', id: '11111111-1111-4111-8111-111111111111' },
    { contact: '+96550000002', name: 'Second', type: 'customer', id: '22222222-2222-4222-8222-222222222222' },
  ],
}

/** The batch that carries the template of the company over SMS only. */
const SMS_BATCH_WITH_TEMPLATE = {
  channel: 'sms',
  templateId: TEMPLATE.id,
  templateVariables: { customer_first_name: 'John' },
  recipients: BATCH.recipients,
}

/** The batch that carries the template of the company over email only. */
const EMAIL_BATCH_WITH_TEMPLATE = {
  channel: 'email',
  templateId: TEMPLATE.id,
  templateVariables: { customer_first_name: 'John <b>Doe</b> & "x"' },
  recipients: [
    { contact: 'first@example.com', name: 'First', type: 'customer', id: '11111111-1111-4111-8111-111111111111' },
    { contact: 'second@example.com', name: 'Second', type: 'customer', id: '22222222-2222-4222-8222-222222222222' },
  ],
}

/**
 * The batch that reaches the two channels.
 *
 * The destination of a text message is a telephone number and the
 * destination of an email is a post address, so the batch carries one of
 * each: every channel is reached on a destination it can carry.
 */
const BOTH_BATCH_WITH_TEMPLATE = {
  channel: 'both',
  templateId: TEMPLATE.id,
  templateVariables: { customer_first_name: 'John' },
  recipients: [
    { contact: '+96550000001', name: 'First', type: 'customer', id: '11111111-1111-4111-8111-111111111111' },
    { contact: 'second@example.com', name: 'Second', type: 'customer', id: '22222222-2222-4222-8222-222222222222' },
  ],
}

/** The date of the sender, in the language of a recipient. */
function dateOf(locale: 'en' | 'ar'): string {
  return locale === 'ar' ? '15/03/2024' : '03/15/2024'
}

describe('POST /api/send-notification with a batch of recipients', () => {
  beforeEach(() => {
    jest.clearAllMocks()

    // The clock of the sender is frozen: the date of the message is the
    // date of the moment, and not the date of the wall clock.
    jest.useFakeTimers()
    jest.setSystemTime(NOW)

    mockSavedLocaleOfRecipient.mockResolvedValue(null)

    // The gateway of the company: a destination that carries no telephone
    // number is refused, exactly as the real gateway refuses it.
    mockSendSms.mockImplementation(async (_settings: unknown, to: string) =>
      isPhone(to)
        ? { success: true, messageId: 'sms-1' }
        : {
            success: false,
            errorMessage: 'Invalid phone number. Expected a GCC mobile number.',
            issue: { code: 'INVALID_RECIPIENT_PHONE' },
          },
    )

    // The platform of the emails: a destination that carries no post address
    // is refused, exactly as the platform refuses it.
    mockSendWithResend.mockImplementation(
      async (_config: unknown, to: string) =>
        isEmail(to)
          ? { success: true, messageId: 'email-1' }
          : {
              success: false,
              errorMessage: 'The message could not be sent.',
              issue: { code: 'EMAIL_DELIVERY_FAILED' },
            },
    )
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('one success and one failure keep their counts, their order and their identity', async () => {
    mockSendSms
      .mockResolvedValueOnce({ success: true, messageId: 'sms-1' })
      .mockResolvedValueOnce({
        success: false,
        errorMessage: 'SMS delivery failed',
        issue: { code: 'SMS_DELIVERY_FAILED' },
      })

    const response = await POST(request(BATCH, true))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.success).toBe(false)
    expect(body.totalSent).toBe(1)
    expect(body.totalFailed).toBe(1)
    expect(body.results).toHaveLength(2)

    expect(body.results[0]).toMatchObject({
      channel: 'sms',
      recipient: '+96550000001',
      success: true,
      messageId: 'sms-1',
    })
    expect(body.results[1]).toMatchObject({
      channel: 'sms',
      recipient: '+96550000002',
      success: false,
      errorMessage: 'SMS delivery failed',
    })
    expect(body.results[1].issue).toEqual({ code: 'SMS_DELIVERY_FAILED' })
  })

  test('the public field of a failure never carries the text of a provider', async () => {
    mockSendSms.mockResolvedValue({
      success: false,
      errorMessage: 'SMS delivery failed',
      issue: { code: 'SMS_DELIVERY_FAILED' },
      providerResponse: { providerError: INTERNAL_MARKER },
    })

    const response = await POST(request(BATCH, true))
    const raw = JSON.stringify(await response.json())

    expect(raw).not.toContain(INTERNAL_MARKER)
    expect(raw).not.toContain('ECONNREFUSED')
  })

  test('the legacy body of a result stays the same when the request does not ask for the new representation', async () => {
    mockSendSms.mockResolvedValue({
      success: false,
      errorMessage: 'SMS delivery failed',
      issue: { code: 'SMS_DELIVERY_FAILED' },
    })

    const response = await POST(request(BATCH, false))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.results[0].issue).toBeUndefined()
    expect(body.results[0].errorMessage).toBe('SMS delivery failed')
  })

  test('the language of each recipient is resolved on its own', async () => {
    mockSavedLocaleOfRecipient
      .mockResolvedValueOnce('en')
      .mockResolvedValueOnce(null)

    await POST(request(SMS_BATCH_WITH_TEMPLATE, false))

    // The message of the first recipient is written in English and the
    // message of the second one in Arabic: the date of each message says so.
    const englishMessage = mockSendSms.mock.calls[0][2] as string
    const arabicMessage = mockSendSms.mock.calls[1][2] as string

    expect(englishMessage).toContain(dateOf('en'))
    expect(englishMessage).not.toContain(dateOf('ar'))
    expect(arabicMessage).toContain(dateOf('ar'))
    expect(arabicMessage).not.toContain(dateOf('en'))
  })

  test('the text that reaches the gateway is written in the language of its recipient', async () => {
    mockSavedLocaleOfRecipient
      .mockResolvedValueOnce('en')
      .mockResolvedValueOnce(null)

    await POST(request(SMS_BATCH_WITH_TEMPLATE, false))

    const englishMessage = mockSendSms.mock.calls[0][2] as string
    const arabicMessage = mockSendSms.mock.calls[1][2] as string

    expect(englishMessage).toContain(dateOf('en'))
    expect(englishMessage).not.toContain(dateOf('ar'))
    expect(arabicMessage).toContain(dateOf('ar'))
    expect(arabicMessage).not.toContain(dateOf('en'))

    // The name of the customer is text in the message of the gateway.
    expect(englishMessage).toContain('John')
  })

  test('the email that reaches the platform is written in the language of its recipient', async () => {
    mockSavedLocaleOfRecipient
      .mockResolvedValueOnce('en')
      .mockResolvedValueOnce(null)

    await POST(request(EMAIL_BATCH_WITH_TEMPLATE, false))

    // The destination of an email is a post address.
    expect(mockSendWithResend.mock.calls[0][1]).toBe('first@example.com')
    expect(mockSendWithResend.mock.calls[1][1]).toBe('second@example.com')

    const englishSubject = mockSendWithResend.mock.calls[0][2] as string
    const arabicSubject = mockSendWithResend.mock.calls[1][2] as string
    const englishBody = mockSendWithResend.mock.calls[0][3] as string
    const arabicBody = mockSendWithResend.mock.calls[1][3] as string

    expect(englishSubject).toContain(dateOf('en'))
    expect(englishSubject).not.toContain(dateOf('ar'))
    expect(arabicSubject).toContain(dateOf('ar'))
    expect(arabicSubject).not.toContain(dateOf('en'))

    expect(englishBody).toContain(dateOf('en'))
    expect(arabicBody).toContain(dateOf('ar'))

    // The subject carries no markup and the body is HTML: the name of the
    // customer is text in the one and text in the other as well.
    expect(englishSubject).toContain('John <b>Doe</b> & "x"')
    // The quote of the value stays a quote of the text: it cannot end the
    // text it sits in.
    expect(englishBody).toContain('John &lt;b&gt;Doe&lt;/b&gt; &amp; "x"')
  })

  test('every channel of a batch that reaches two channels is reached on a destination it can carry', async () => {
    mockSavedLocaleOfRecipient
      .mockResolvedValueOnce('en')
      .mockResolvedValueOnce(null)

    const response = await POST(request(BOTH_BATCH_WITH_TEMPLATE, false))
    const body = await response.json()

    // The text message reaches the gateway on the telephone number, and the
    // email reaches the platform on the post address.
    expect(mockSendSms.mock.calls[0][1]).toBe('+96550000001')
    expect(mockSendSms.mock.calls[0][2]).toContain(dateOf('en'))

    expect(mockSendWithResend.mock.calls[1][1]).toBe('second@example.com')
    expect(mockSendWithResend.mock.calls[1][2]).toContain(dateOf('ar'))
    expect(mockSendWithResend.mock.calls[1][3]).toContain(dateOf('ar'))

    // The destination that cannot carry the channel is refused by the
    // provider, and the batch still answers 200.
    expect(response.status).toBe(200)
    expect(body.totalSent).toBe(2)
    expect(body.totalFailed).toBe(2)
  })

  test('a failure while the content of a recipient is composed never hides the messages that were sent', async () => {
    mockSavedLocaleOfRecipient
      .mockResolvedValueOnce('en')
      .mockRejectedValueOnce(new Error('the relationship could not be read'))

    const response = await POST(request(SMS_BATCH_WITH_TEMPLATE, true))
    const body = await response.json()

    // The batch answers 200: the failure of one recipient is the failure of
    // that recipient.
    expect(response.status).toBe(200)
    expect(body.results).toHaveLength(2)
    expect(body.totalSent).toBe(1)
    expect(body.totalFailed).toBe(1)

    expect(body.results[0]).toMatchObject({
      channel: 'sms',
      recipient: '+96550000001',
      success: true,
      messageId: 'sms-1',
    })
    expect(body.results[1]).toMatchObject({
      channel: 'sms',
      recipient: '+96550000002',
      success: false,
    })
    expect(body.results[1].errorMessage).toBe('Message could not be sent')
    expect(body.results[1].issue).toEqual({ code: 'DELIVERY_FAILED' })

    // The message of the first recipient went out, and it went out once.
    expect(mockSendSms).toHaveBeenCalledTimes(1)
    expect(mockSendSms.mock.calls[0][2]).toContain(dateOf('en'))
  })
})

test('keeps operator-entered SMS text verbatim for both recipients', async () => {
  mockSendSms.mockClear()
  const smsContent = 'Tenant ١٢ {{current_date}} PIN 001234'
  await POST(request({ ...SMS_BATCH_WITH_TEMPLATE, templateId: undefined, smsContent }, false))
  expect(mockSendSms.mock.calls.map(call => call[2])).toEqual([smsContent, smsContent])
})
