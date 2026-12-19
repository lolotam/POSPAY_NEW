import { withTenant, type TenantDb } from '@/lib/db'
import { tenantIdOf } from '@/lib/db/system-tenant'
import type { TenantContext } from '@/lib/db/tenant-context'
import { eq, and, gte, sql } from 'drizzle-orm'
import { smsSettings, notificationLogs, notificationUsage, customers, tenants } from '@/lib/db/schema'
import type { SendSmsRequest, SendSmsResult, SmsSettings } from '../types'
import { toGccCountryCode } from '@/lib/utils/countries'
import type { GccCountryCode } from '@/lib/utils/countries'
import { sendSms } from './index'
import { rateLimitedDeliveryFailure } from '../delivery'

/**
 * Send SMS with full logging and rate limiting
 */
export async function sendSmsWithLogging(
  request: SendSmsRequest,
  tenant: TenantContext,
  { redact = false }: { redact?: boolean } = {},
): Promise<SendSmsResult & { logId?: string }> {
  const { to, message, userId, templateId, defaultCountry, ...metadata } = request
  const tenantId = tenantIdOf(tenant)

  // 1. Get SMS settings
  const [settings] = await withTenant(tenant, tx =>
    tx.select().from(smsSettings).where(eq(smsSettings.tenantId, tenantId)),
  )

  if (!settings) {
    return {
      success: false,
      errorMessage: 'SMS settings not configured',
      issue: { code: 'SMS_SETTINGS_MISSING' },
    }
  }

  if (!settings.isEnabled) {
    return {
      success: false,
      errorMessage: 'SMS is disabled',
      issue: { code: 'SMS_DISABLED' },
    }
  }

  // 2. Check rate limits
  try {
    const rateLimitResult = await withTenant(tenant, tx => checkRateLimits(tx, tenantId, settings))
    if (!rateLimitResult.allowed) {
      const failure = rateLimitedDeliveryFailure()
      return {
        success: false,
        errorMessage: rateLimitResult.message,
        issue: failure.issue,
      }
    }
  } catch (e) {
    if (redact) return { success: false, issue: { code: 'DELIVERY_FAILED' } }
    console.error('Rate limit check failed, continuing:', e)
  }

  // 3. Create pending log entry
  let logId: string | undefined
  try {
    const [logEntry] = await withTenant(tenant, tx => tx
      .insert(notificationLogs)
      .values({
        tenantId,
        channel: 'sms',
        status: 'pending',
        recipientType: metadata.recipientType || 'manual',
        recipientId: metadata.recipientId,
        recipientName: metadata.recipientName,
        recipientContact: redact ? '[redacted]' : to,
        templateId: templateId || null,
        content: redact ? '[redacted]' : message,
        entityType: metadata.entityType,
        entityId: metadata.entityId,
        entityReference: metadata.entityReference,
        provider: settings.provider,
        sentBy: userId,
      })
      .returning(),
    )
    logId = logEntry.id
  } catch (e) {
    console.error('Failed to create SMS log entry:', e)
  }

  // 4. Send SMS
  const result = await sendSms(settings as SmsSettings, to, message, defaultCountry)

  // 5. Update log with result
  const pendingLogId = logId
  if (pendingLogId) {
    try {
      await withTenant(tenant, tx => tx
        .update(notificationLogs)
        .set({
          status: result.success ? 'sent' : 'failed',
          providerMessageId: result.messageId,
          providerResponse: redact ? undefined : result.providerResponse,
          errorMessage: redact ? result.issue?.code : result.errorMessage,
          cost: result.cost?.toString(),
          segments: result.segments,
          sentAt: result.success ? new Date() : null,
        })
        .where(and(eq(notificationLogs.id, pendingLogId), eq(notificationLogs.tenantId, tenantId))),
      )
    } catch (e) {
      console.error('Failed to update SMS log:', e)
    }
  }

  // 6. Update usage statistics
  try {
    await withTenant(tenant, tx => updateUsageStats(tx, tenantId, 'sms', result.success))
  } catch (e) {
    console.error('Failed to update SMS usage stats:', e)
  }

  return {
    ...result,
    logId,
  }
}

/**
 * Check daily and monthly rate limits
 */
async function checkRateLimits(
  db: TenantDb,
  tenantId: string,
  settings: typeof smsSettings.$inferSelect
): Promise<{ allowed: boolean; message?: string }> {
  const now = new Date()
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

  // Count today's messages
  const [dailyCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(notificationLogs)
    .where(
      and(
        eq(notificationLogs.tenantId, tenantId),
        eq(notificationLogs.channel, 'sms'),
        gte(notificationLogs.createdAt, startOfDay)
      )
    )

  if (settings.dailyLimit && dailyCount.count >= settings.dailyLimit) {
    return {
      allowed: false,
      message: `Daily SMS limit (${settings.dailyLimit}) reached`,
    }
  }

  // Count this month's messages
  const [monthlyCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(notificationLogs)
    .where(
      and(
        eq(notificationLogs.tenantId, tenantId),
        eq(notificationLogs.channel, 'sms'),
        gte(notificationLogs.createdAt, startOfMonth)
      )
    )

  if (settings.monthlyLimit && monthlyCount.count >= settings.monthlyLimit) {
    return {
      allowed: false,
      message: `Monthly SMS limit (${settings.monthlyLimit}) reached`,
    }
  }

  return { allowed: true }
}

/**
 * Update monthly usage statistics
 */
async function updateUsageStats(db: TenantDb, tenantId: string, channel: 'sms' | 'email', success: boolean): Promise<void> {
  const now = new Date()
  const periodMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0]

  // Upsert usage record
  await db
    .insert(notificationUsage)
    .values({
      tenantId,
      channel,
      periodMonth,
      sentCount: success ? 1 : 0,
      failedCount: success ? 0 : 1,
    })
    .onConflictDoUpdate({
      target: [notificationUsage.tenantId, notificationUsage.channel, notificationUsage.periodMonth],
      set: {
        sentCount: success
          ? sql`${notificationUsage.sentCount} + 1`
          : notificationUsage.sentCount,
        failedCount: success
          ? notificationUsage.failedCount
          : sql`${notificationUsage.failedCount} + 1`,
      },
    })
}

/**
 * Get current usage for a tenant
 */
export async function getSmsUsage(tenant: TenantContext): Promise<{
  sentToday: number
  sentThisMonth: number
  dailyLimit: number
  monthlyLimit: number
}> {
  const tenantId = tenantIdOf(tenant)
  const now = new Date()
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

  // Get settings
  return withTenant(tenant, async db => {
    const [settings] = await db
      .select()
      .from(smsSettings)
      .where(eq(smsSettings.tenantId, tenantId))

    // Count today's messages
    const [dailyCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.tenantId, tenantId),
          eq(notificationLogs.channel, 'sms'),
          eq(notificationLogs.status, 'sent'),
          gte(notificationLogs.createdAt, startOfDay)
        )
      )

    // Count this month's messages
    const [monthlyCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.tenantId, tenantId),
          eq(notificationLogs.channel, 'sms'),
          eq(notificationLogs.status, 'sent'),
          gte(notificationLogs.createdAt, startOfMonth)
        )
      )

    return {
      sentToday: Number(dailyCount.count) || 0,
      sentThisMonth: Number(monthlyCount.count) || 0,
      dailyLimit: settings?.dailyLimit || 500,
      monthlyLimit: settings?.monthlyLimit || 10000,
    }
  })
}

/**
 * The country of the company, when it is a GCC country.
 *
 * The country decides how a recipient number that carries no country code is
 * read, so it is looked up before the number is normalized.
 *
 * @param tenantContext The authorized context of the company the message belongs to.
 * @returns The country of the company, or null when it names no GCC country.
 */
export async function companyCountry(tenantContext: TenantContext): Promise<GccCountryCode | null> {
  const tenant = await withTenant(
    tenantContext,
    tx => tx.query.tenants.findFirst({
      where: eq(tenants.id, tenantIdOf(tenantContext)),
      columns: { country: true },
    }),
  )

  return toGccCountryCode(tenant?.country)
}

/**
 * The country of a recipient: the country of the customer when the recipient
 * is a customer, otherwise the country of the company.
 *
 * @param tenantContext The authorized context of the company the message belongs to.
 * @param recipient The recipient the message goes to.
 * @param fallback The country of the company, used when the recipient is not
 *   a customer or its country is not known.
 * @param known The countries of the customers looked up so far.
 * @returns The country of the recipient, or undefined when it is not known.
 */
export async function recipientCountry(
  tenantContext: TenantContext,
  recipient: { type?: string; id?: string },
  fallback: GccCountryCode | null,
  known: Map<string, GccCountryCode | null>
): Promise<GccCountryCode | undefined> {
  const { id } = recipient
  if (recipient.type === 'customer' && id) {
    let country = known.get(id)

    if (country === undefined) {
      const customer = await withTenant(tenantContext, tx => tx.query.customers.findFirst({
        where: and(
          eq(customers.tenantId, tenantIdOf(tenantContext)),
          eq(customers.id, id),
        ),
        columns: { country: true },
      }))

      country = toGccCountryCode(customer?.country)
      known.set(id, country)
    }

    if (country) return country
  }

  return fallback ?? undefined
}
