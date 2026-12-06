/** @jest-environment node */

/**
 * The SMS providers normalize the recipient number to a GCC mobile number
 * before they send anything: the generic gateway and WebSMS take the digits
 * only, the generic HTTP provider and Twilio take the E.164 form. A number
 * that is not a GCC mobile number is never sent.
 */

import { sendSms } from '@/lib/notifications/sms'
import { sendWithGenericHttp } from '@/lib/notifications/sms/providers/generic'
import { sendWithWebSms } from '@/lib/notifications/sms/providers/websms'
import { sendWithTwilio } from '@/lib/notifications/sms/providers/twilio'
import type { SmsSettings, WebSmsConfig, TwilioConfig, GenericHttpConfig } from '@/lib/notifications/types'
import type { GccCountryCode } from '@/lib/utils/countries'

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

const GENERIC_HTTP_CONFIG: GenericHttpConfig = {
  apiUrl: 'https://gateway.test/sms',
  method: 'POST',
  headers: {},
  authType: 'none',
  authValue: '',
  messageParam: 'text',
  recipientParam: 'to',
  staticParams: [],
}

/** The parameters the gateway received, read from the request body. */
function sentParams(callIndex = 0): URLSearchParams {
  const options = fetchMock.mock.calls[callIndex][1] as RequestInit
  const body = typeof options.body === 'string' ? options.body : ''
  return new URLSearchParams(body)
}

/** The parameters the gateway received, read from the request URL. */
function sentQueryParams(callIndex = 0): URLSearchParams {
  const url = String(fetchMock.mock.calls[callIndex][0])
  return new URLSearchParams(new URL(url).search)
}

function okTextResponse(text = '1701:message-1') {
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(text),
  })
}

describe('the generic SMS gateway', () => {
  it('sends the GCC number as digits only', async () => {
    okTextResponse()

    const result = await sendSms(gatewaySettings(), '50000000', 'hello')

    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentParams().get('to')).toBe('96550000000')
  })

  it('sends a Saudi number that carries its country code', async () => {
    okTextResponse()

    const result = await sendSms(gatewaySettings(), '+966 512 345 678', 'hello')

    expect(result.success).toBe(true)
    expect(sentParams().get('to')).toBe('966512345678')
  })

  it('reads a local number in the country of the recipient', async () => {
    okTextResponse()

    const result = await sendSms(gatewaySettings(), '55123456', 'hello', 'QA')

    expect(result.success).toBe(true)
    expect(sentParams().get('to')).toBe('97455123456')
  })

  it('reads a local number in Kuwait when the country of the recipient is unknown', async () => {
    okTextResponse()

    const result = await sendSms(gatewaySettings(), '50000000', 'hello')

    expect(result.success).toBe(true)
    expect(sentParams().get('to')).toBe('96550000000')
  })

  it('reads the digits written in Arabic-Indic figures', async () => {
    okTextResponse()

    const result = await sendSms(gatewaySettings(), '٥٥١٢٣٤٥٦', 'hello', 'QA')

    expect(result.success).toBe(true)
    expect(sentParams().get('to')).toBe('97455123456')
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

  describe('the mobile numbers of every country', () => {
    const VALID_CASES: Array<[string, GccCountryCode, string]> = [
      ['50000000', 'KW', '96550000000'],
      ['60000000', 'KW', '96560000000'],
      ['90000000', 'KW', '96590000000'],
      ['512345678', 'SA', '966512345678'],
      ['501234567', 'AE', '971501234567'],
      ['36000000', 'BH', '97336000000'],
      ['66000000', 'BH', '97366000000'],
      ['33123456', 'QA', '97433123456'],
      ['55123456', 'QA', '97455123456'],
      ['66123456', 'QA', '97466123456'],
      ['77123456', 'QA', '97477123456'],
      ['71234567', 'OM', '96871234567'],
      ['91234567', 'OM', '96891234567'],
    ]

    it.each(VALID_CASES)('sends %s of %s to %s', async (number, country, expected) => {
      okTextResponse()

      const result = await sendSms(gatewaySettings(), number, 'hello', country)

      expect(result.success).toBe(true)
      expect(sentParams().get('to')).toBe(expected)
    })

    const INVALID_CASES: Array<[string, GccCountryCode]> = [
      ['22345678', 'KW'],
      ['31123456', 'KW'],
      ['412345678', 'SA'],
      ['412345678', 'AE'],
      ['17234567', 'BH'],
      ['40123456', 'QA'],
      ['21234567', 'OM'],
    ]

    it.each(INVALID_CASES)('does not send %s of %s, because it is not a mobile number', async (number, country) => {
      const result = await sendSms(gatewaySettings(), number, 'hello', country)

      expect(result.success).toBe(false)
      expect(result.errorMessage).toMatch(/phone number/i)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  it('does not send a landline that carries its country code', async () => {
    const result = await sendSms(gatewaySettings(), '+971412345678', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the generic HTTP provider', () => {
  it('sends the number in E.164, with the plus', async () => {
    okTextResponse()

    const result = await sendWithGenericHttp(GENERIC_HTTP_CONFIG, '+965 5000 0000', 'hello')

    expect(result.success).toBe(true)
    expect(sentParams().get('to')).toBe('+96550000000')
    expect(fetchMock.mock.calls[0][1].body).toBe('to=%2B96550000000&text=hello')
  })

  it('does not send a number that is not a GCC mobile number', async () => {
    const result = await sendWithGenericHttp(GENERIC_HTTP_CONFIG, '+96522345678', 'hello')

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
    expect(sentParams().get('to')).toBe('96550000000')
  })

  it('does not send a number that is not a GCC number', async () => {
    const result = await sendWithWebSms(WEB_SMS_CONFIG, '0771234567', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not send a landline', async () => {
    const result = await sendWithWebSms(WEB_SMS_CONFIG, '+96522345678', 'hello')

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
    expect(sentParams().get('To')).toBe('+96550000000')
  })

  it('does not send a number that is not a GCC number', async () => {
    const result = await sendWithTwilio(TWILIO_CONFIG, '0771234567', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not send a landline', async () => {
    const result = await sendWithTwilio(TWILIO_CONFIG, '+96522345678', 'hello')

    expect(result.success).toBe(false)
    expect(result.errorMessage).toMatch(/phone number/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the gateway that takes its parameters in the URL', () => {
  it('sends the number as digits only', async () => {
    okTextResponse()

    const result = await sendSms({ ...gatewaySettings(), genericMethod: 'GET' }, '50000000', 'hello')

    expect(result.success).toBe(true)
    expect(sentQueryParams().get('to')).toBe('96550000000')
  })
})
