import { withTenant } from '@/lib/db'
import { systemTenant } from '@/lib/db/system-tenant'
import { eq, and, gte } from 'drizzle-orm'
import { notificationTemplates, notificationLogs, customers } from '@/lib/db/schema'
import { toGccCountryCode } from '@/lib/utils/countries'
import { prepareTemplate, type RenderContext } from './templates/renderer'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { sendSmsWithLogging, companyCountry } from './sms/send'
import { sendEmailWithLogging } from './email/send'
import { resolveRecipientLocale } from './recipient-locale'

export type TriggerEvent =
  | 'appointment_confirmed'
  | 'appointment_reminder'
  | 'work_order_completed'
  | 'work_order_invoiced'
  | 'sale_completed'
  | 'reservation_confirmed'
  | 'estimate_approved'
  | 'estimate_rejected'
  | 'delivery_dispatched'
  | 'delivery_delivered'

interface TriggerContext extends RenderContext {
  recipientPhone?: string
  recipientEmail?: string
  /** The country of the recipient, when the caller knows it. */
  recipientCountry?: string
}

/**
 * Trigger auto-notifications for a given event.
 * Finds matching templates with isAutoTrigger=true and triggerEvent matching,
 * renders them, and sends via configured channels.
 *
 * Deduplication: skips if same template sent to same recipient within 5 minutes.
 */
export async function triggerNotification(
  tenantId: string,
  event: TriggerEvent,
  context: TriggerContext,
): Promise<void> {
  if (context.tenantId !== tenantId) return
  const tenantContext = systemTenant(tenantId, 'resolve an automatic notification for the company')
  try {
    const { templates, customer } = await withTenant(tenantContext, async tx => {
      const templates = await tx.query.notificationTemplates.findMany({
        where: and(
          eq(notificationTemplates.tenantId, tenantId),
          eq(notificationTemplates.isAutoTrigger, true),
          eq(notificationTemplates.isActive, true),
          eq(notificationTemplates.triggerEvent, event),
        ),
      })
      const customer = templates.length && context.customerId ? await tx.query.customers.findFirst({
        where: and(eq(customers.tenantId, tenantId), eq(customers.id, context.customerId)),
      }) : undefined
      return { templates, customer }
    })
    if (!templates.length || (context.customerId && !customer)) return

    const phone = context.recipientPhone || customer?.phone
    const email = context.recipientEmail || customer?.email
    const recipientCountry = phone ? (
      toGccCountryCode(context.recipientCountry) ??
      toGccCountryCode(customer?.country) ??
      await companyCountry(tenantContext)
    ) : null

    // Customers have no verified account relationship. Explicit job addresses
    // are manual destinations, so they use the same Arabic fallback.
    const now = context.now ?? new Date()
    const locale = resolveRecipientLocale({})
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000)
    const isRecent = (templateId: string, recipient: string, channel: 'sms' | 'email') =>
      withTenant(tenantContext, tx => tx.query.notificationLogs.findFirst({
        where: and(
          eq(notificationLogs.tenantId, tenantId),
          eq(notificationLogs.templateId, templateId),
          eq(notificationLogs.recipientContact, recipient),
          eq(notificationLogs.channel, channel),
          gte(notificationLogs.sentAt, fiveMinAgo),
        ),
      }))

    for (const template of templates) {
      const renderContext = { ...context, tenantId, now, locale, requireReferences: true }
      if ((template.channel === 'sms' || template.channel === 'both') && phone && template.smsContent &&
          !await isRecent(template.id, phone, 'sms')) {
        const render = await prepareTemplate(COMPANY_SCOPE, { ...renderContext, channel: 'sms' }, tenantContext)
        await sendSmsWithLogging({
          to: phone,
          message: render(template.smsContent),
          templateId: template.id,
          defaultCountry: recipientCountry ?? undefined,
        }, tenantContext)
      }

      if ((template.channel === 'email' || template.channel === 'both') && email && template.emailSubject &&
          template.emailBody && !await isRecent(template.id, email, 'email')) {
        const render = await prepareTemplate(COMPANY_SCOPE, { ...renderContext, channel: 'email' }, tenantContext)
        // The body is an HTML document, so values are escaped there.
        await sendEmailWithLogging({
          to: email,
          subject: render(template.emailSubject),
          body: render(template.emailBody, true),
          templateId: template.id,
        }, tenantContext)
      }
    }
  } catch (error) {
    // Don't let notification failures break the main workflow
    console.error(`Auto-trigger notification failed for event ${event}:`, error)
  }
}
