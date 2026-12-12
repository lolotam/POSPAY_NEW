/** @jest-environment node */
/**
 * A batch of messages can fail for one recipient and succeed for another.
 * The route answers 200 for the whole batch, so the result of each recipient
 * carries its own outcome, and the public fields of a failure never carry
 * the text of a provider or of an exception.
 *
 * The language of a message is the language of its recipient: the text that
 * reaches the provider is read here, at the boundary of the provider, and
 * not in a mock of the renderer.
 */

/** The marker of a provider text that must never reach a public field. */
const INTERNAL_MARKER = 'ECONNREFUSED 10.0.0.5:587 connect failed'

const mockSendSmsWithLogging = jest.fn()
const mockSendEmailWithLogging = jest.fn()
const mockSavedLocaleOfRecipient = jest.fn()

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

jest.mock('@/lib/auth', () => ({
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
  const { notificationTemplates } = jest.requireActual('@/lib/db/schema')
  // The template of the company is the only row the reader finds: the rows
  // of the company itself are not read here.
  const rowsOf = (table: unknown) => (table === notificationTemplates ? [TEMPLATE] : [])
  const select = () => ({
    from: (table: unknown) => ({
      where: async () => rowsOf(table),
    }),
  })

  return {
    db: { select },
    withTenant: jest.fn(async (session: object, cb: (db: unknown) => Promise<unknown>) => {
      // The scope of the request is loaded inside the transaction, exactly as
      // the real one does it, so the route sees a company scope.
      const { setRequestScope, COMPANY_SCOPE } = jest.requireActual('@/lib/branches/scope')
      setRequestScope(session, COMPANY_SCOPE)
      return cb({ select })
    }),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications', () => {
  // The renderer is the one of the product: the message that reaches the
  // provider is the message the sender composed.
  const { renderTemplate } = jest.requireActual('@/lib/notifications/templates/renderer')

  return {
    renderTemplate,
    sendSmsWithLogging: (...args: unknown[]) => mockSendSmsWithLogging(...args),
    sendEmailWithLogging: (...args: unknown[]) => mockSendEmailWithLogging(...args),
    companyCountry: jest.fn(async () => 'KW'),
    recipientCountry: jest.fn(async () => 'KW'),
  }
})

jest.mock('@/lib/notifications/recipient-locale', () => ({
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

const BATCH = {
  channel: 'sms',
  smsContent: 'Hello',
  recipients: [
    { contact: '+96550000001', name: 'First', type: 'customer', id: '11111111-1111-4111-8111-111111111111' },
    { contact: '+96550000002', name: 'Second', type: 'customer', id: '22222222-2222-4222-8222-222222222222' },
  ],
}

/** The batch that carries the template of the company. */
const TEMPLATED_BATCH = {
  channel: 'both',
  templateId: TEMPLATE.id,
  templateVariables: { customer_first_name: 'John <b>Doe</b> & "x"' },
  recipients: BATCH.recipients,
}

/** The date of the sender, in the language of a recipient. */
function dateOf(locale: 'en' | 'ar'): string {
  return new Date().toLocaleDateString(
    locale === 'ar' ? 'ar-KW-u-nu-latn' : 'en-GB',
    { year: 'numeric', month: 'short', day: 'numeric' },
  )
}

/** The batch that carries the template of the company over SMS only. */
const SMS_BATCH_WITH_TEMPLATE = {
  channel: 'sms',
  templateId: TEMPLATE.id,
  templateVariables: { customer_first_name: 'John' },
  recipients: BATCH.recipients,
}

describe('POST /api/send-notification with a batch of recipients', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSavedLocaleOfRecipient.mockResolvedValue(null)
  })

  test('one success and one failure keep their counts, their order and their identity', async () => {
    mockSendSmsWithLogging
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
    mockSendSmsWithLogging.mockResolvedValue({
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
    mockSendSmsWithLogging.mockResolvedValue({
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
    mockSendSmsWithLogging.mockResolvedValue({ success: true, messageId: 'sms-1' })
    mockSavedLocaleOfRecipient
      .mockResolvedValueOnce('en')
      .mockResolvedValueOnce(null)

    await POST(request(BATCH, false))

    expect(mockSendSmsWithLogging.mock.calls[0][0]).toMatchObject({ locale: 'en' })
    expect(mockSendSmsWithLogging.mock.calls[1][0]).toMatchObject({ locale: 'ar' })
  })

  test('the message that reaches the provider is written in the language of its recipient', async () => {
    mockSendSmsWithLogging.mockResolvedValue({ success: true, messageId: 'sms-1' })
    mockSendEmailWithLogging.mockResolvedValue({ success: true, messageId: 'email-1' })
    mockSavedLocaleOfRecipient
      .mockResolvedValueOnce('en')
      .mockResolvedValueOnce(null)

    await POST(request(TEMPLATED_BATCH, false))

    const englishDate = dateOf('en')
    const arabicDate = dateOf('ar')

    // The text of the SMS of every recipient.
    const englishSms = mockSendSmsWithLogging.mock.calls[0][0].message as string
    const arabicSms = mockSendSmsWithLogging.mock.calls[1][0].message as string

    expect(englishSms).toContain(englishDate)
    expect(englishSms).not.toContain(arabicDate)
    expect(arabicSms).toContain(arabicDate)
    expect(arabicSms).not.toContain(englishDate)

    // The subject of the email of every recipient.
    const englishSubject = mockSendEmailWithLogging.mock.calls[0][0].subject as string
    const arabicSubject = mockSendEmailWithLogging.mock.calls[1][0].subject as string

    expect(englishSubject).toContain(englishDate)
    expect(englishSubject).not.toContain(arabicDate)
    expect(arabicSubject).toContain(arabicDate)

    // The body of the email of every recipient.
    const englishBody = mockSendEmailWithLogging.mock.calls[0][0].body as string
    const arabicBody = mockSendEmailWithLogging.mock.calls[1][0].body as string

    expect(englishBody).toContain(englishDate)
    expect(arabicBody).toContain(arabicDate)

    // The subject carries no markup and the body is HTML: the name of the
    // customer is text in the one and text in the other as well.
    expect(englishSubject).toContain('John <b>Doe</b> & "x"')
    expect(englishBody).toContain('John &lt;b&gt;Doe&lt;/b&gt; &amp; &quot;x&quot;')
  })

  test('a failure while the content of a recipient is composed never hides the messages that were sent', async () => {
    mockSendSmsWithLogging.mockResolvedValue({ success: true, messageId: 'sms-1' })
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
    expect(mockSendSmsWithLogging).toHaveBeenCalledTimes(1)
    expect(mockSendSmsWithLogging.mock.calls[0][0]).toMatchObject({ locale: 'en' })
  })
})
