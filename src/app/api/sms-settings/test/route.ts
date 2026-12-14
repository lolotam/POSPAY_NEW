import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { eq } from 'drizzle-orm'
import { smsSettings } from '@/lib/db/schema'
import { sendSms } from '@/lib/notifications/sms'
import { companyCountry } from '@/lib/notifications/sms/send'
import type { SmsSettings } from '@/lib/notifications/types'
import { logError } from '@/lib/ai/error-logger'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody } from '@/lib/validation'
import { testSmsSchema } from '@/lib/validation/schemas/users'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { errorResponse } from '@/lib/errors/response'
import { deliveryMessage } from '@/lib/i18n/delivery-messages'

// POST - Test SMS connection or send test message
export async function POST(request: Request) {
  try {
    const session = await authWithCompany()
    if (!session?.user?.tenantId) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    // The country of the company decides how a test number that carries no
    // country code is read.
    const company = await companyCountry(session)

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before the body is read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, testSmsSchema)
      if (!parsed.success) return parsed.response
      const { testPhone } = parsed.data

      // Get current settings
      const [settings] = await db
        .select()
        .from(smsSettings)
        .where(eq(smsSettings.tenantId, session.user.tenantId))

      if (!settings) {
        return errorResponse(
          request,
          {
            success: false,
            errorMessage: 'SMS settings not configured. Please save settings first.',
          },
          { status: 200, issue: { code: 'SMS_SETTINGS_MISSING' } }
        )
      }

      if (!settings.isEnabled) {
        return errorResponse(
          request,
          {
            success: false,
            errorMessage: 'SMS is disabled. Please enable it in settings.',
          },
          { status: 200, issue: { code: 'SMS_DISABLED' } }
        )
      }

      if (!settings.genericApiUrl) {
        return errorResponse(
          request,
          {
            success: false,
            errorMessage: 'SMS Gateway URL is not configured.',
          },
          { status: 200, issue: { code: 'SMS_GATEWAY_UNCONFIGURED' } }
        )
      }

      // Send test SMS directly (without logging to avoid database issues).
      //
      // The number of the test is entered by hand, so it has no saved
      // language of its own: the message of the product is written in
      // Arabic, with a business label in the same language. The result the
      // operator reads is in the language of the screen.
      const testMessage = deliveryMessage('ar', 'sms.test', {
        businessName:
          session.user.tenantName || deliveryMessage('ar', 'sms.businessFallback'),
      })

      const result = await sendSms(settings as SmsSettings, testPhone, testMessage, company ?? undefined)

      if (result.providerResponse) {
        console.error('SMS provider response:', result.providerResponse)
      }

      return errorResponse(
        request,
        {
          success: result.success,
          errorMessage: result.errorMessage,
          messageId: result.messageId,
        },
        {
          status: 200,
          issue: result.success ? undefined : result.issue ?? { code: 'DELIVERY_FAILED' },
        },
      )
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/sms-settings/test', error)
    console.error('POST /api/sms-settings/test error:', error)
    return errorResponse(
      request,
      {
        success: false,
        errorMessage: 'Failed to test SMS',
      },
      { status: 200, issue: { code: 'DELIVERY_FAILED' } }
    )
  }
}
