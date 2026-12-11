/** @jest-environment node */
/**
 * A batch of messages can fail for one recipient and succeed for another.
 * The route answers 200 for the whole batch, so the result of each recipient
 * carries its own outcome, and the public fields of a failure never carry
 * the text of a provider or of an exception.
 */

/** The marker of a provider text that must never reach a public field. */
const INTERNAL_MARKER = 'ECONNREFUSED 10.0.0.5:587 connect failed'

const mockSendSmsWithLogging = jest.fn()
const mockSendEmailWithLogging = jest.fn()
const mockSavedLocaleOfRecipient = jest.fn()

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

jest.mock('@/lib/db', () => ({
  db: {},
  withTenant: jest.fn(async (session: object, cb: (db: unknown) => Promise<unknown>) => {
    // The scope of the request is loaded inside the transaction, exactly as
    // the real one does it, so the route sees a company scope.
    const { setRequestScope, COMPANY_SCOPE } = jest.requireActual('@/lib/branches/scope')
    setRequestScope(session, COMPANY_SCOPE)
    return cb({})
  }),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications', () => ({
  sendSmsWithLogging: (...args: unknown[]) => mockSendSmsWithLogging(...args),
  sendEmailWithLogging: (...args: unknown[]) => mockSendEmailWithLogging(...args),
  renderTemplate: jest.fn(async (_scope: unknown, template: string) => template),
  companyCountry: jest.fn(async () => 'KW'),
  recipientCountry: jest.fn(async () => 'KW'),
}))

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
})
