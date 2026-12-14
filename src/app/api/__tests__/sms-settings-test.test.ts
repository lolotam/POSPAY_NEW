/** @jest-environment node */
/**
 * The test message of the SMS settings screen is a message of the product,
 * so it is written in Arabic whatever the language of the screen. Its failure
 * answers 200 with a failed operation, and its public fields never carry the
 * text of a provider.
 */

/** The marker of a provider text that must never reach a public field. */
const INTERNAL_MARKER = 'ECONNREFUSED 10.0.0.5:587 connect failed'

const mockSendSms = jest.fn()
let mockSettingsRows: Array<Record<string, unknown>> = []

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

jest.mock('@/lib/db', () => ({
  db: {},
  withTenant: jest.fn(async (session: object, cb: (db: unknown) => Promise<unknown>) => {
    const { setRequestScope, COMPANY_SCOPE } = jest.requireActual('@/lib/branches/scope')
    setRequestScope(session, COMPANY_SCOPE)
    return cb({
      select: jest.fn(() => {
        const chain: Record<string, unknown> = {}
        chain.from = jest.fn(() => chain)
        chain.where = jest.fn(() => chain)
        chain.limit = jest.fn(async () => mockSettingsRows)
        chain.then = (
          resolve: (value: unknown[]) => unknown,
          reject: (reason: unknown) => unknown,
        ) => Promise.resolve(mockSettingsRows).then(resolve, reject)
        return chain
      }),
    })
  }),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications/sms', () => ({
  sendSms: (...args: unknown[]) => mockSendSms(...args),
}))

jest.mock('@/lib/notifications/sms/send', () => ({
  companyCountry: jest.fn(async () => 'KW'),
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/sms-settings/test/route'
import { deliveryMessage } from '@/lib/i18n/delivery-messages'

const ENABLED_SETTINGS = {
  id: 'sms-1',
  tenantId: 'tenant-1',
  isEnabled: true,
  genericApiUrl: 'https://sms.example.test/send',
  genericMethod: 'POST',
  genericMessageParam: 'msg',
  genericRecipientParam: 'phone',
}

function request(body: unknown, contract: boolean): NextRequest {
  return new NextRequest('http://localhost/api/sms-settings/test', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(contract ? { 'X-PosPay-Error-Contract': '1' } : {}),
    },
    body: JSON.stringify(body),
  })
}

describe('POST /api/sms-settings/test', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSettingsRows = [ENABLED_SETTINGS]
  })

  test('the test message of the product is written in Arabic', async () => {
    mockSendSms.mockResolvedValue({ success: true, messageId: 'sms-99' })

    await POST(request({ action: 'send_test', testPhone: '+96550001111' }, false))

    const sentMessage = mockSendSms.mock.calls[0][2] as string
    expect(sentMessage).toBe(
      deliveryMessage('ar', 'sms.test', { businessName: 'Auto Care Center' }),
    )
    expect(sentMessage).toContain('رسالة')
    expect(sentMessage).toContain('Auto Care Center')
  })

  test('a business with no name gets the Arabic fallback label', async () => {
    const { auth } = jest.requireMock('@/lib/auth') as {
      auth: jest.Mock
    }
    auth.mockResolvedValueOnce({
      user: { id: 'user-1', tenantId: 'tenant-1', tenantName: null, role: 'owner' },
    })
    mockSendSms.mockResolvedValue({ success: true, messageId: 'sms-99' })

    await POST(request({ action: 'send_test', testPhone: '+96550001111' }, false))

    expect(mockSendSms.mock.calls[0][2]).toBe(
      deliveryMessage('ar', 'sms.test', {
        businessName: deliveryMessage('ar', 'sms.businessFallback'),
      }),
    )
  })

  test('a refused delivery answers 200 with a safe code and no provider text', async () => {
    mockSendSms.mockResolvedValue({
      success: false,
      errorMessage: 'SMS delivery failed',
      issue: { code: 'SMS_DELIVERY_FAILED' },
      providerResponse: { providerError: INTERNAL_MARKER },
    })

    const response = await POST(request({ action: 'send_test', testPhone: '+96550001111' }, true))
    const raw = JSON.stringify(await response.json())

    expect(response.status).toBe(200)
    expect(raw).not.toContain(INTERNAL_MARKER)
    expect(raw).toContain('SMS_DELIVERY_FAILED')
    expect(raw).toContain('SMS delivery failed')
  })

  test('settings that are not saved keep their legacy sentence', async () => {
    mockSettingsRows = []

    const response = await POST(request({ action: 'send_test', testPhone: '+96550001111' }, false))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.success).toBe(false)
    expect(body.errorMessage).toBe('SMS settings not configured. Please save settings first.')
    expect(mockSendSms).not.toHaveBeenCalled()
  })

  test('a disabled service keeps its legacy sentence', async () => {
    mockSettingsRows = [{ ...ENABLED_SETTINGS, isEnabled: false }]

    const response = await POST(request({ action: 'send_test', testPhone: '+96550001111' }, false))
    const body = await response.json()

    expect(body.errorMessage).toBe('SMS is disabled. Please enable it in settings.')
  })

  test('a gateway with no address keeps its legacy sentence', async () => {
    mockSettingsRows = [{ ...ENABLED_SETTINGS, genericApiUrl: null }]

    const response = await POST(request({ action: 'send_test', testPhone: '+96550001111' }, false))
    const body = await response.json()

    expect(body.errorMessage).toBe('SMS Gateway URL is not configured.')
  })
})
