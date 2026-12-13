import { withTenant } from '@/lib/db'
import { tenantIdOf } from '@/lib/db/system-tenant'
import type { TenantContext } from '@/lib/db/tenant-context'
import { eq } from 'drizzle-orm'
import { tenants } from '@/lib/db/schema'
import type { ResendConfig, SendEmailResult } from '../types'
import { sendWithResend } from './providers/resend'

/**
 * Send email via platform Resend account.
 * All tenant notification emails are sent from <tenant-slug>@<NEXT_PUBLIC_BASE_DOMAIN>
 */
export async function sendEmail(
  tenantContext: TenantContext,
  to: string | string[],
  subject: string,
  htmlBody: string,
  textBody?: string
): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    return {
      success: false,
      errorMessage: 'Platform email not configured',
      issue: { code: 'EMAIL_DELIVERY_FAILED' },
    }
  }

  // Look up tenant for from address
  const tenant = await withTenant(tenantContext, tx =>
    tx.query.tenants.findFirst({
      where: eq(tenants.id, tenantIdOf(tenantContext)),
      columns: { slug: true, name: true, email: true },
    }),
  )

  if (!tenant) {
    return {
      success: false,
      errorMessage: 'Tenant not found',
      issue: { code: 'EMAIL_DELIVERY_FAILED' },
    }
  }

  const baseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN || 'pospay.systems'
  const config: ResendConfig = {
    apiKey,
    fromName: tenant.name,
    fromEmail: `${tenant.slug}@${baseDomain}`,
    replyTo: tenant.email,
  }

  return sendWithResend(config, to, subject, htmlBody, textBody)
}
