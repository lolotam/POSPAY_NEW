import type { SmsSettings, SendSmsResult } from '../types'
import { normalizeGccPhoneDigits } from '@/lib/utils/phone'
import type { GccCountryCode } from '@/lib/utils/countries'
import { PROVIDER_FAILURE_TEXT } from '../delivery'

/**
 * Send SMS using ERPNext-style generic HTTP gateway
 */
export async function sendSms(
  settings: SmsSettings,
  to: string,
  message: string,
  defaultCountry?: GccCountryCode
): Promise<SendSmsResult> {
  if (!settings.isEnabled) {
    return {
      success: false,
      errorMessage: 'SMS is not enabled',
      issue: { code: 'SMS_DISABLED' },
    }
  }

  if (!settings.genericApiUrl) {
    return {
      success: false,
      errorMessage: 'SMS Gateway URL is not configured',
      issue: { code: 'SMS_GATEWAY_UNCONFIGURED' },
    }
  }

  // The recipient is a GCC mobile number, written the way the gateway wants
  // it: the digits only, without the plus. A number that carries no country
  // code belongs to the country of the recipient, which is Kuwait when the
  // country of the recipient is not known.
  const formattedPhone = normalizeGccPhoneDigits(to, defaultCountry)
  if (!formattedPhone) {
    return {
      success: false,
      errorMessage: 'Invalid phone number. Expected a GCC mobile number.',
      issue: { code: 'INVALID_RECIPIENT_PHONE' },
    }
  }

  // Build parameters
  const params = new URLSearchParams()

  // Add static parameters first (API key, sender ID, etc.)
  const staticParams = settings.genericStaticParams as Array<{ key: string; value: string }> || []
  for (const param of staticParams) {
    if (param.key) {
      // Allow empty values (for flags like "sendsms")
      params.set(param.key, param.value || '')
    }
  }

  // Add message and recipient parameters
  const messageParam = settings.genericMessageParam || 'text'
  const recipientParam = settings.genericRecipientParam || 'to'
  params.set(recipientParam, formattedPhone)
  params.set(messageParam, message)

  try {
    const method = settings.genericMethod || 'POST'
    let url = settings.genericApiUrl
    const fetchOptions: RequestInit = { method }

    if (method === 'GET') {
      // GET: Append params to URL
      const separator = url.includes('?') ? '&' : '?'
      url = `${url}${separator}${params.toString()}`
    } else {
      // POST: Send as form-encoded body
      fetchOptions.headers = { 'Content-Type': 'application/x-www-form-urlencoded' }
      fetchOptions.body = params.toString()
    }

    const response = await fetch(url, fetchOptions)
    const responseText = await response.text()

    console.log('SMS Gateway Response:', responseText)

    // Try to parse as JSON
    let responseData: Record<string, unknown>
    try {
      responseData = JSON.parse(responseText)
    } catch {
      responseData = { raw: responseText }
    }

    // Check for success indicators
    // Some gateways answer "1701" or "1701:messageId" for success.
    // Other gateways may return JSON with status fields
    const isSuccess = response.ok && (
      // Plain text success codes
      responseText.startsWith('1701') ||
      responseText.toLowerCase().includes('success') ||
      responseText.toLowerCase() === 'ok' ||
      // JSON success indicators
      responseData.status === '1701' ||
      responseData.status === 1701 ||
      responseData.success === true ||
      responseData.code === 0 ||
      responseData.code === '0' ||
      // If HTTP 200 and no obvious error, assume success
      (response.ok && !responseText.toLowerCase().includes('error') && !responseText.toLowerCase().includes('fail'))
    )

    if (isSuccess) {
      // Look for common message ID fields
      const messageId =
        responseData.group_id ||
        responseData.id ||
        responseData.messageId ||
        responseData.message_id ||
        responseData.msgid ||
        responseData.smsid

      return {
        success: true,
        messageId: messageId ? String(messageId).trim() : undefined,
        segments: 1,
        providerResponse: responseData,
      }
    }

    // The answer of the provider stays in the diagnostics. The sentence that
    // leaves the product is the safe one of the public outcome, so no body of
    // the provider and no secret of the gateway reaches a screen.
    const providerError =
      responseData.error ||
      responseData.message ||
      responseData.error_message ||
      responseText ||
      `HTTP ${response.status}: ${response.statusText}`

    return {
      success: false,
      errorMessage: PROVIDER_FAILURE_TEXT.sms,
      issue: { code: 'SMS_DELIVERY_FAILED' },
      providerResponse: { ...responseData, providerError: String(providerError) },
    }
  } catch (error) {
    // The message of the exception stays in the diagnostics.
    return {
      success: false,
      errorMessage: PROVIDER_FAILURE_TEXT.sms,
      issue: { code: 'SMS_DELIVERY_FAILED' },
      providerResponse: { error: String(error) },
    }
  }
}

/**
 * Test SMS gateway connection
 */
export async function testSmsConnection(settings: SmsSettings): Promise<{
  success: boolean
  message: string
}> {
  if (!settings.genericApiUrl) {
    return {
      success: false,
      message: 'SMS Gateway URL is not configured',
    }
  }

  try {
    // Just check if the endpoint is reachable
    const response = await fetch(settings.genericApiUrl, { method: 'HEAD' })
    return {
      success: true,
      message: `Gateway reachable. Status: ${response.status}`,
    }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Connection failed',
    }
  }
}
