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
import { validateBody } from '@/lib/validation'
import { sendNotificationSchema } from '@/lib/validation/schemas/settings'

// POST - Send SMS or email notification
export async function POST(request: Request) {
  try {
    const session = await auth()
    if (!session?.user?.tenantId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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

    // Resolve content
    let finalSmsContent = smsContent
    let finalEmailSubject = emailSubject
    let finalEmailBody = emailBody

    if (template) {
      // Render template with variables
      const renderContext = {
        tenantId: session.user.tenantId,
        variables: templateVariables,
      }

      if (template.smsContent && (channel === 'sms' || channel === 'both')) {
        finalSmsContent = await renderTemplate(COMPANY_SCOPE, template.smsContent, renderContext)
      }

      if (template.emailSubject && (channel === 'email' || channel === 'both')) {
        finalEmailSubject = await renderTemplate(COMPANY_SCOPE, template.emailSubject, renderContext)
      }

      if (template.emailBody && (channel === 'email' || channel === 'both')) {
        finalEmailBody = await renderTemplate(COMPANY_SCOPE, template.emailBody, renderContext)
      }
    }

    // The country of the recipient decides how a number that carries no
    // country code is read: the country of the customer when the recipient is
    // a customer, otherwise the country of the company.
    const company = channel === 'email' ? null : await companyCountry(session.user.tenantId)
    const knownCustomerCountries = new Map<string, GccCountryCode | null>()

    // Send to all recipients
    const results: SendNotificationResult['results'] = []
    let totalSent = 0
    let totalFailed = 0

    for (const recipient of recipients) {
      // Send SMS
      if ((channel === 'sms' || channel === 'both') && finalSmsContent) {
        const defaultCountry = await recipientCountry(
          session.user.tenantId,
          recipient,
          company,
          knownCustomerCountries,
        )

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
        })

        results.push({
          channel: 'sms',
          recipient: recipient.contact,
          success: smsResult.success,
          messageId: smsResult.messageId,
          errorMessage: smsResult.errorMessage,
        })

        if (smsResult.success) totalSent++
        else totalFailed++
      }

      // Send Email
      if ((channel === 'email' || channel === 'both') && finalEmailSubject && finalEmailBody) {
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
        })

        results.push({
          channel: 'email',
          recipient: recipient.contact,
          success: emailResult.success,
          messageId: emailResult.messageId,
          errorMessage: emailResult.errorMessage,
        })

        if (emailResult.success) totalSent++
        else totalFailed++
      }
    }

    const response: SendNotificationResult = {
      success: totalFailed === 0,
      results,
      totalSent,
      totalFailed,
    }

    return NextResponse.json(response)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/send-notification', error)
    return NextResponse.json({ error: 'Failed to send notification' }, { status: 500 })
  }
}
