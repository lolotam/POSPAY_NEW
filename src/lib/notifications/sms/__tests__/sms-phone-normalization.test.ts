/** @jest-environment node */

/**
 * The SMS providers normalize the recipient number to a GCC number before they
 * send anything: the generic gateway and WebSMS take the digits only, Twilio
 * takes the E.164 form. A number that is not a GCC number is never sent.
 */

import { sendSms } from '@/lib/notifications/sms'
import { sendWithWebSms } from '@/lib/notifications/sms/providers/websms'
import { sendWithTwilio } from '@/lib/notifications/sms/providers/twilio'
import type { SmsSettings, WebSmsConfig, TwilioConfig } from '@/lib/notifications/types'

const fetchMock = jest.fn()

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
})

function gatewaySettings(): SmsSettings {
  return {
    id: 'settings-1',
    tenantId: 'tenant-1',
    provider: 'generic_http',
    isEnabled: true,
    genericApiUrl: 'https://gateway.test/sms',
    genericMethod: 'POST',
    genericMessageParam: 'text',
    genericRecipientParam: 'to',
    genericStaticParams: [],
    createdAt: new Date(0),
    updatedAt: new Date(0),
  }
}

const WEB_SMS_CONFIG: WebSmsConfig = {
  apiKey: 'api-key',
  apiToken: 'api-token',
  senderId: 'POSPAY',
}

const TWILIO_CONFIG: TwilioConfig = {
  accountSid: 'AC-test',
  authToken: 'auth-token',
  phoneNumber: '+96550000001',
}

describe('the generic SMS gateway', () => {
  it('sends the GCC number as digits only', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve('1701:message-1'),
    })

    const result = await sendSms(gatewaySettings(), '50000000', 'hello')

    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1].body).toContain('to=96550000000')
  })

  it('sends a Saudi number that carries its country code', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve('1701:message-1'),
    })

    const result = await sendSms(gatewaySettings(), '+966 512 345 678', 'hello')

    expect(result.success).toBe(true)
    expect(fetchMock.mock.calls[0][1].body).toContain('to=966512345678')
  })

  it('does not send a trunk zero number, because the default country has no trunk zero', async () => {
    const result = await sendSms(gatewaySettings(), '0512345678', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not send a number that is not a GCC number', async () => {
    const result = await sendSms(gatewaySettings(), '0771234567', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the WebSMS provider', () => {
  it('sends the GCC number as digits only', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve('0|message-1|1'),
    })

    const result = await sendWithWebSms(WEB_SMS_CONFIG, '+965 5000 0000', 'hello')

    expect(result.success).toBe(true)
    expect(fetchMock.mock.calls[0][1].body).toContain('to=96550000000')
  })

  it('does not send a number that is not a GCC number', async () => {
    const result = await sendWithWebSms(WEB_SMS_CONFIG, '0771234567', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the Twilio provider', () => {
  it('sends the GCC number in E.164', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ sid: 'SM123', price: '-0.05' }),
    })

    const result = await sendWithTwilio(TWILIO_CONFIG, '50000000', 'hello')

    expect(result.success).toBe(true)
    expect(fetchMock.mock.calls[0][1].body).toContain('To=%2B96550000000')
  })

  it('does not send a number that is not a GCC number', async () => {
    const result = await sendWithTwilio(TWILIO_CONFIG, '0771234567', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
