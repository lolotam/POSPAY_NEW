import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { eq, and } from 'drizzle-orm'
import { notificationTemplates } from '@/lib/db/schema'
import { sendSmsWithLogging, sendEmailWithLogging, renderTemplate, companyCountry, recipientCountry } from '@/lib/notifications'
import { COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import type { GccCountryCode } from '@/lib/utils/countries'
import type { SendNotificationResult } from '@/lib/notifications/types'
import { logError } from '@/lib/ai/error-logger'
import type { AppLocale } from '@/i18n/config'
import { validateBody } from '@/lib/validation'
import { sendNotificationSchema } from '@/lib/validation/schemas/settings'
import { errorResponse, varyHeaderOf } from '@/lib/errors/response'
import { isErrorContractEnabled } from '@/lib/errors/contract'
import {
  resolveRecipientLocale,
  savedLocaleOfRecipient,
} from '@/lib/notifications/recipient-locale'

// POST - Send SMS or email notification
export async function POST(request: Request) {
  try {
    const session = await auth()
    if (!session?.user?.tenantId) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    // Station 1.9b: the notification screen has no branch dimension, so it is
    // a company screen: a scoped person is refused before any read (B7, OD-3).
    // The check runs for every request and not only when a template is named,
    // so free content cannot skip it.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const parsed = await validateBody(request, sendNotificationSchema)
    if (!parsed.success) return parsed.response
    const {
      channel,
      recipients,
      templateId,
      templateVariables,
      smsContent,
      emailSubject,
      emailBody,
      entityType,
      entityId,
      entityReference,
    } = parsed.data

    // Get template if using one (within RLS context)
    let template: typeof notificationTemplates.$inferSelect | null = null
    if (templateId) {
      template = await withTenant(session, async (db) => {
        // Station 1.9b: a screen with no branch dimension is a company screen:
        // a scoped person is refused before any read (B7, OD-3).
        requireCompanyScreen(scopeOf(session))

        const [t] = await db
          .select()
          .from(notificationTemplates)
          .where(and(
            eq(notificationTemplates.id, templateId),
            eq(notificationTemplates.tenantId, session.user.tenantId)
          ))
        return t || null
      })
    }

    // The content of the tenant is rendered inside the loop of the
    // recipients, never before it: the product fragments of the message
    // follow the language of the recipient, so one template can carry two
    // languages in the same batch. The text the operator typed is never
    // rendered: it is what it is.
    const renderFor = async (
      content: string,
      locale: AppLocale,
      escapeHtml: boolean,
    ): Promise<string> =>
      renderTemplate(COMPANY_SCOPE, content, {
        tenantId: session.user.tenantId,
        variables: templateVariables,
        locale,
        escapeHtml,
      })

    // The country of the recipient decides how a number that carries no
    // country code is read: the country of the customer when the recipient is
    // a customer, otherwise the country of the company.
    const company = channel === 'email' ? null : await companyCountry(session.user.tenantId)
    const knownCustomerCountries = new Map<string, GccCountryCode | null>()

    // Send to all recipients
    const results: SendNotificationResult['results'] = []
    let totalSent = 0
    let totalFailed = 0

    // The descriptor of a failure is a part of the new representation only:
    // the legacy body of the result stays exactly as it was.
    const contractEnabled = isErrorContractEnabled(request)

    for (const recipient of recipients) {
      // The language of this recipient, resolved against the destination the
      // message really goes to. A recipient that the company does not know, a
      // destination that the row does not carry and a manual address all end
      // at Arabic.
      const savedLocale = await savedLocaleOfRecipient({
        tenantId: session.user.tenantId,
        type: recipient.type,
        id: recipient.id,
        contact: recipient.contact,
      })

      // Send SMS
      if (channel === 'sms' || channel === 'both') {
        const defaultCountry = await recipientCountry(
          session.user.tenantId,
          recipient,
          company,
          knownCustomerCountries,
        )

        const locale = resolveRecipientLocale({ saved: savedLocale })

        // The template is rendered for this recipient, in this language. A
        // text message carries no markup, so its values are not escaped.
        const finalSmsContent = template?.smsContent
          ? await renderFor(template.smsContent, locale, false)
          : smsContent

        if (finalSmsContent) {
          const smsResult = await sendSmsWithLogging({
            to: recipient.contact,
            message: finalSmsContent,
            tenantId: session.user.tenantId,
            userId: session.user.id,
            recipientType: recipient.type || 'manual',
            recipientId: recipient.id,
            recipientName: recipient.name,
            entityType,
            entityId,
            entityReference,
            templateId,
            defaultCountry,
            locale,
          })

          const smsOutcome: SendNotificationResult['results'][number] = {
            channel: 'sms',
            recipient: recipient.contact,
            success: smsResult.success,
            messageId: smsResult.messageId,
            errorMessage: smsResult.errorMessage,
          }

          if (contractEnabled && !smsResult.success && smsResult.issue) {
            smsOutcome.issue = smsResult.issue
          }

          results.push(smsOutcome)

          if (smsResult.success) totalSent++
          else totalFailed++
        }
      }

      // Send Email
      if (channel === 'email' || channel === 'both') {
        const locale = resolveRecipientLocale({ saved: savedLocale })

        // The subject carries no markup; the body is HTML, so the values of
        // the body are escaped and a name that carries tags stays a name.
        const finalEmailSubject = template?.emailSubject
          ? await renderFor(template.emailSubject, locale, false)
          : emailSubject
        const finalEmailBody = template?.emailBody
          ? await renderFor(template.emailBody, locale, true)
          : emailBody

        if (finalEmailSubject && finalEmailBody) {
          const emailResult = await sendEmailWithLogging({
            to: recipient.contact,
            subject: finalEmailSubject,
            body: finalEmailBody,
            tenantId: session.user.tenantId,
            userId: session.user.id,
            recipientType: recipient.type || 'manual',
            recipientId: recipient.id,
            recipientName: recipient.name,
            entityType,
            entityId,
            entityReference,
            templateId,
            locale,
          })

          const emailOutcome: SendNotificationResult['results'][number] = {
            channel: 'email',
            recipient: recipient.contact,
            success: emailResult.success,
            messageId: emailResult.messageId,
            errorMessage: emailResult.errorMessage,
          }

          if (contractEnabled && !emailResult.success && emailResult.issue) {
            emailOutcome.issue = emailResult.issue
          }

          results.push(emailOutcome)

          if (emailResult.success) totalSent++
          else totalFailed++
        }
      }
    }

    const response: SendNotificationResult = {
      success: totalFailed === 0,
      results,
      totalSent,
      totalFailed,
    }

    // The two representations are kept apart for any cache that holds them:
    // both of them declare the header they vary by.
    return NextResponse.json(response, {
      headers: { Vary: varyHeaderOf(null) },
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/send-notification', error)
    return errorResponse(
      request,
      { error: 'Failed to send notification' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}
