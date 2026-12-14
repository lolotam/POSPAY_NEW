import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { eq, and } from 'drizzle-orm'
import { notificationTemplates } from '@/lib/db/schema'
import { sendSmsWithLogging, sendEmailWithLogging, companyCountry } from '@/lib/notifications'
import { COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { toGccCountryCode } from '@/lib/utils/countries'
import { NotificationReferenceError, prepareTemplate, type RenderContext } from '@/lib/notifications/templates/renderer'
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
  recipientReference,
  savedLocaleOfRecipient,
} from '@/lib/notifications/recipient-locale'

/**
 * The sentence of a message that could not be composed.
 *
 * The adapter reads this sentence and turns it into the code of the
 * catalogue, so the legacy body of the result says the same thing as the
 * new one.
 */
const PREPARATION_FAILED = 'Message could not be sent'

// POST - Send SMS or email notification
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

    const tenantId = session.user.tenantId
    const now = new Date()
    const references = {
      customer: 'customerId', vehicle: 'vehicleId', appointment: 'appointmentId', sale: 'saleId',
      work_order: 'workOrderId', 'work-order': 'workOrderId',
      estimate: 'estimateId', insurance_estimate: 'estimateId', 'insurance-estimate': 'estimateId',
    } as const
    const reference = entityType && Object.hasOwn(references, entityType)
      ? references[entityType as keyof typeof references]
      : undefined
    if (entityId && !reference) {
      return errorResponse(request, { error: 'Invalid notification entity' }, { status: 400, issue: { code: 'VALIDATION_FAILED' } })
    }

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
      if (!template) {
        return errorResponse(request, { error: 'Template not found' }, { status: 404, issue: { code: 'NOT_FOUND' } })
      }
    }

    // The content of the tenant is rendered inside the loop of the
    // recipients, never before it: the product fragments of the message
    // follow the language of the recipient, so one template can carry two
    // languages in the same batch. The text the operator typed is never
    // rendered: it is what it is.
    const entityContext: RenderContext = {
      tenantId,
      now,
      variables: templateVariables,
      requireReferences: true,
      ...(entityId && reference ? { [reference]: entityId } : {}),
    }
    const renderFor = (locale: AppLocale, channel: 'sms' | 'email') =>
      prepareTemplate(COMPANY_SCOPE, { ...entityContext, locale, channel }, session)

    // Entity metadata is persisted for free-form sends as well.
    if (entityId) await renderFor(resolveRecipientLocale({}), channel === 'email' ? 'email' : 'sms')

    // The country decides how a number without an international code is read.
    const company = channel === 'email' ? null : await companyCountry(session)

    // The results of the batch: one entry per message, in the order of the
    // recipients.
    const results: SendNotificationResult['results'] = []
    let totalSent = 0
    let totalFailed = 0

    // The descriptor of a failure is a part of the new representation only:
    // the legacy body of the result stays exactly as it was.
    const contractEnabled = isErrorContractEnabled(request)

    // The content of every recipient is composed before the first message
    // goes out. A failure while the content of one recipient is composed is
    // the failure of that recipient: it never hides the messages of the
    // others, and a retry of the batch never sends a message twice.
    type PreparedChannel = 'sms' | 'email'
    interface PreparedRecipient {
      recipient: (typeof recipients)[number]
      sms: { content: string; defaultCountry: GccCountryCode | undefined; locale: AppLocale } | null
      email: { subject: string; body: string; locale: AppLocale } | null
      failures: PreparedChannel[]
    }

    const prepared: PreparedRecipient[] = []
    const failPreparation = (entry: PreparedRecipient) => {
      if (channel !== 'email') entry.failures.push('sms')
      if (channel !== 'sms') entry.failures.push('email')
      prepared.push(entry)
    }

    for (const recipient of recipients) {
      const entry: PreparedRecipient = {
        recipient,
        sms: null,
        email: null,
        failures: [],
      }

      // The language of this recipient, resolved against the destination the
      // message really goes to. A recipient that the company does not know, a
      // destination that the row does not carry and a manual address all end
      // at Arabic.
      let savedLocale: AppLocale | null = null
      let recipientCountry: GccCountryCode | null = null
      try {
        if (recipient.id) {
          const row = await withTenant(session, tx => recipientReference(tx, tenantId, recipient))
          if (!row) {
            failPreparation(entry)
            continue
          }
          recipientCountry = toGccCountryCode(row.country)
        }
        savedLocale = await savedLocaleOfRecipient({
          session,
          type: recipient.type,
          id: recipient.id,
          contact: recipient.contact,
        })
      } catch (error) {
        // The language of a message never decides whether the message goes
        // out: a relationship that cannot be read leaves this recipient
        // without a message, and the failure is the failure of this
        // recipient.
        logError('api/send-notification', error)
        failPreparation(entry)
        continue
      }

      const locale = resolveRecipientLocale({ saved: savedLocale })

      // Send SMS
      if (channel === 'sms' || channel === 'both') {
        try {
          const defaultCountry = recipientCountry ?? company ?? undefined

          // The template is rendered for this recipient, in this language. A
          // text message carries no markup, so its values are not escaped.
          const finalSmsContent = template?.smsContent
            ? (await renderFor(locale, 'sms'))(template.smsContent)
            : smsContent

          if (finalSmsContent) {
            entry.sms = { content: finalSmsContent, defaultCountry, locale }
          }
        } catch (error) {
          logError('api/send-notification', error)
          entry.failures.push('sms')
        }
      }

      // Send Email
      if (channel === 'email' || channel === 'both') {
        try {
          // The subject carries no markup; the body is HTML, so the values of
          // the body are escaped and a name that carries tags stays a name.
          const render = template?.emailSubject || template?.emailBody ? await renderFor(locale, 'email') : null
          const finalEmailSubject = template?.emailSubject && render ? render(template.emailSubject) : emailSubject
          const finalEmailBody = template?.emailBody && render ? render(template.emailBody, true) : emailBody

          if (finalEmailSubject && finalEmailBody) {
            entry.email = { subject: finalEmailSubject, body: finalEmailBody, locale }
          }
        } catch (error) {
          logError('api/send-notification', error)
          entry.failures.push('email')
        }
      }

      prepared.push(entry)
    }

    // Nothing goes out before every recipient is composed.
    for (const entry of prepared) {
      const recipient = entry.recipient

      // Send SMS
      if (entry.sms) {
        const smsResult = await sendSmsWithLogging({
          to: recipient.contact,
          message: entry.sms.content,
          userId: session.user.id,
          recipientType: recipient.type || 'manual',
          recipientId: recipient.id,
          recipientName: recipient.name,
          entityType,
          entityId,
          entityReference,
          templateId,
          defaultCountry: entry.sms.defaultCountry,
          locale: entry.sms.locale,
        }, session)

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
      } else if (entry.failures.includes('sms')) {
        // The content of this recipient could not be composed: the failure
        // is the one of this recipient, and the batch still answers 200.
        const smsOutcome: SendNotificationResult['results'][number] = {
          channel: 'sms',
          recipient: recipient.contact,
          success: false,
          errorMessage: PREPARATION_FAILED,
        }

        if (contractEnabled) {
          smsOutcome.issue = { code: 'DELIVERY_FAILED' }
        }

        results.push(smsOutcome)
        totalFailed++
      }

      // Send Email
      if (entry.email) {
        const emailResult = await sendEmailWithLogging({
          to: recipient.contact,
          subject: entry.email.subject,
          body: entry.email.body,
          userId: session.user.id,
          recipientType: recipient.type || 'manual',
          recipientId: recipient.id,
          recipientName: recipient.name,
          entityType,
          entityId,
          entityReference,
          templateId,
          locale: entry.email.locale,
        }, session)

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
      } else if (entry.failures.includes('email')) {
        const emailOutcome: SendNotificationResult['results'][number] = {
          channel: 'email',
          recipient: recipient.contact,
          success: false,
          errorMessage: PREPARATION_FAILED,
        }

        if (contractEnabled) {
          emailOutcome.issue = { code: 'DELIVERY_FAILED' }
        }

        results.push(emailOutcome)
        totalFailed++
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

    if (error instanceof NotificationReferenceError) {
      return errorResponse(request, { error: 'Notification entity not found' }, { status: 404, issue: { code: 'NOT_FOUND' } })
    }

    logError('api/send-notification', error)
    return errorResponse(
      request,
      { error: 'Failed to send notification' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}
