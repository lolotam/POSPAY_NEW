import { EMAIL_OTP_EXPIRY_MINUTES } from '@/lib/auth/email-otp-policy'
import { CONTACT_EMAILS } from '@/lib/config/contact'
import { DEFAULT_LOCALE, dirOf, type AppLocale } from '@/i18n/config'
import { FALLBACK_TIME_ZONE } from '@/i18n/formatting'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money'
import { gregorianYear, notificationFormatting } from '@/lib/notifications/templates/presentation'
import { deliveryMessage } from '@/lib/i18n/delivery-messages'

// System-level email transport for OTP and system emails
// Independent of tenant email settings
// Uses Resend API (pospay.systems verified domain)

/** Escape HTML entities to prevent XSS in email templates */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * The name of the product, in the language of the message.
 *
 * The name of the environment wins, so a company that renames the product
 * keeps its name in every language. The catalogue holds the default.
 */
function appNameOf(locale: AppLocale): string {
  return process.env.NEXT_PUBLIC_APP_NAME || deliveryMessage(locale, 'appName')
}

/**
 * The document of a message.
 *
 * The document carries the language and the direction of its recipient, so
 * the Arabic message is written from right to left and the English one from
 * left to right, whatever the language of the reader of the mail client.
 */
function htmlDocument(locale: AppLocale, subject: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="${locale}" dir="${dirOf(locale)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin: 0; padding: 0; background: #f8fafc;">
${body}
</body>
</html>`
}

/** The subject, the text and the document of a message. */
export interface ComposedEmail {
  subject: string
  text: string
  html: string
}

export async function sendSystemEmail(options: {
  to: string
  subject: string
  html: string
  text?: string
}) {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      // Never log the body: it carries reset links, OTP codes and invite tokens.
      // Throw (same failure mode as a Resend API error) so callers' catch blocks run.
      console.error('[system-email] RESEND_API_KEY not configured; email not sent')
      throw new Error('Email not configured')
    }
    // Dev fallback: log to console
    console.log('=== SYSTEM EMAIL (RESEND_API_KEY not set) ===')
    console.log(`To: ${options.to}`)
    console.log(`Subject: ${options.subject}`)
    console.log(`Body: ${options.text || options.html}`)
    console.log('==============================================')
    return { success: true, dev: true }
  }

  const senderEmail = CONTACT_EMAILS.noreply
  const senderName = process.env.NEXT_PUBLIC_APP_NAME || 'PosPay System'

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `${senderName} <${senderEmail}>`,
      to: [options.to],
      subject: options.subject,
      html: options.html,
      text: options.text,
    }),
  })

  const data = await res.json().catch(() => ({}))

  if (!res.ok || !data.id) {
    throw new Error(`Resend API error: ${res.status} - ${data.message || res.statusText}`)
  }

  return { success: true, messageId: data.id }
}

/** The footer of a message: the name of the product and the year. */
function footerOf(locale: AppLocale): string {
  return deliveryMessage(locale, 'footer.rights', {
    year: gregorianYear(new Date(), FALLBACK_TIME_ZONE),
    appName: appNameOf(locale),
  })
}

/**
 * The invitation of a staff member.
 *
 * The invitation is written in the language of the recipient: the saved
 * preference of the account that owns the address of the invitation, or
 * Arabic. The inviter writes the invitation, but the inviter does not decide
 * the language of the invitee.
 */
export function composeStaffInviteEmail(options: {
  inviterName: string
  companyName: string
  role: string
  inviteUrl: string
  locale?: AppLocale
}): ComposedEmail {
  const locale = options.locale ?? DEFAULT_LOCALE
  const appName = appNameOf(locale)
  const { inviterName, companyName, role, inviteUrl } = options
  const days = notificationFormatting(DEFAULT_CURRENCY_CODE, new Date(), { locale, channel: 'email' }).formatCount(7)

  // Escape user-provided values to prevent HTML injection in emails. The
  // sentences that carry a name are escaped whole, so the name never reaches
  // the document unescaped.
  const safeCompanyName = escapeHtml(companyName)
  const safeInviteUrl = escapeHtml(inviteUrl)

  const subject = deliveryMessage(locale, 'invite.subject', {
    appName,
    companyName,
  })

  return {
    subject,
    text: deliveryMessage(locale, 'invite.text', {
      appName,
      companyName,
      inviterName,
      role,
      inviteUrl,
      days,
    }),
    html: htmlDocument(
      locale,
      subject,
      `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; background: #ffffff;">
        <!-- Header -->
        <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
          <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${escapeHtml(appName)}</h1>
        </div>

        <!-- Body -->
        <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
          <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">${escapeHtml(deliveryMessage(locale, 'invite.greeting'))}</p>
          <p style="color: #64748b; font-size: 15px; margin: 0 0 24px 0;">
            ${escapeHtml(deliveryMessage(locale, 'invite.intro', { inviterName, companyName, role, appName }))}
          </p>

          <!-- Company & Role Card -->
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 28px;">
            <table cellpadding="0" cellspacing="0" border="0" style="width: 100%;">
              <tr>
                <td style="width: 44px; vertical-align: top;">
                  <div style="width: 40px; height: 40px; background: #dbeafe; border-radius: 8px; text-align: center; line-height: 40px; font-size: 18px; font-weight: 700; color: #1e40af;">
                    ${escapeHtml(companyName.charAt(0).toUpperCase())}
                  </div>
                </td>
                <td style="padding-left: 12px; vertical-align: top;">
                  <div style="font-size: 15px; font-weight: 600; color: #1e293b;">${safeCompanyName}</div>
                  <div style="font-size: 13px; color: #64748b; margin-top: 2px;">${escapeHtml(deliveryMessage(locale, 'invite.roleLabel', { role }))}</div>
                </td>
              </tr>
            </table>
          </div>

          <!-- CTA Button -->
          <div style="text-align: center; margin-bottom: 28px;">
            <a href="${safeInviteUrl}" style="display: inline-block; background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); color: #ffffff; font-size: 15px; font-weight: 600; padding: 14px 36px; border-radius: 10px; text-decoration: none;">
              ${escapeHtml(deliveryMessage(locale, 'invite.cta'))}
            </a>
          </div>

          <!-- Timer badge -->
          <div style="text-align: center; margin-bottom: 28px;">
            <span style="display: inline-block; background: #fef3c7; color: #92400e; font-size: 13px; font-weight: 600; padding: 6px 16px; border-radius: 20px;">
              ${escapeHtml(deliveryMessage(locale, 'invite.expires', { days }))}
            </span>
          </div>

          <!-- Divider -->
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />

          <p style="color: #94a3b8; font-size: 13px; margin: 0; line-height: 1.5;">
            ${escapeHtml(deliveryMessage(locale, 'invite.ignore'))}
          </p>
        </div>

        <!-- Footer -->
        <div style="text-align: center; padding: 20px 24px;">
          <p style="color: #cbd5e1; font-size: 12px; margin: 0;">
            ${escapeHtml(footerOf(locale))}
          </p>
        </div>
      </div>
    `,
    ),
  }
}

/** Sends the invitation of a staff member. */
export async function sendStaffInviteEmail(options: {
  email: string
  inviterName: string
  companyName: string
  role: string
  inviteUrl: string
  locale?: AppLocale
}) {
  const composed = composeStaffInviteEmail(options)
  return sendSystemEmail({ to: options.email, ...composed })
}

/**
 * The verification code of a registration.
 *
 * The code goes to the address of the flow, so the language of the message is
 * the language of the flow that asked for it, and Arabic when the flow names
 * no supported language.
 */
export function composeOtpEmail(options: { otp: string; locale?: AppLocale }): ComposedEmail {
  const locale = options.locale ?? DEFAULT_LOCALE
  const appName = appNameOf(locale)
  const otp = options.otp
  const digits = otp.split('')

  const minutes = notificationFormatting(DEFAULT_CURRENCY_CODE, new Date(), { locale, channel: 'email' })
    .formatCount(EMAIL_OTP_EXPIRY_MINUTES)
  const subject = deliveryMessage(locale, 'otp.subject', { code: otp, appName })

  return {
    subject,
    text: deliveryMessage(locale, 'otp.text', { code: otp, appName, minutes }),
    html: htmlDocument(
      locale,
      subject,
      `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; background: #ffffff;">
        <!-- Header -->
        <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
          <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${escapeHtml(appName)}</h1>
        </div>

        <!-- Body -->
        <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
          <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">${escapeHtml(deliveryMessage(locale, 'otp.greeting'))}</p>
          <p style="color: #64748b; font-size: 15px; margin: 0 0 28px 0;">
            ${escapeHtml(deliveryMessage(locale, 'otp.intro'))}
          </p>

          <!-- OTP Code Boxes -->
          <div style="text-align: center; margin-bottom: 28px;">
            <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
              <tr>
                ${digits.map(d => `
                  <td style="padding: 0 4px;">
                    <div style="width: 52px; height: 64px; background: #f1f5f9; border: 2px solid #e2e8f0; border-radius: 10px; font-size: 28px; font-weight: 700; color: #1e40af; line-height: 64px; text-align: center;">
                      ${d}
                    </div>
                  </td>
                `).join('')}
              </tr>
            </table>
          </div>

          <!-- Timer badge -->
          <div style="text-align: center; margin-bottom: 28px;">
            <span style="display: inline-block; background: #fef3c7; color: #92400e; font-size: 13px; font-weight: 600; padding: 6px 16px; border-radius: 20px;">
              ${escapeHtml(deliveryMessage(locale, 'otp.expires', { minutes }))}
            </span>
          </div>

          <!-- Divider -->
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />

          <p style="color: #94a3b8; font-size: 13px; margin: 0; line-height: 1.5;">
            ${escapeHtml(deliveryMessage(locale, 'otp.ignore'))}
          </p>
        </div>

        <!-- Footer -->
        <div style="text-align: center; padding: 20px 24px;">
          <p style="color: #cbd5e1; font-size: 12px; margin: 0;">
            ${escapeHtml(footerOf(locale))}
          </p>
        </div>
      </div>
    `,
    ),
  }
}

/** Sends the verification code of a registration. */
export async function sendOtpEmail(email: string, otp: string, locale: AppLocale = DEFAULT_LOCALE) {
  const composed = composeOtpEmail({ otp, locale })
  return sendSystemEmail({ to: email, ...composed })
}

/**
 * The reset of the password of an account.
 *
 * The account carries its own language, so the message is written in it.
 */
export function composeAccountResetEmail(options: {
  fullName: string
  resetUrl: string
  locale?: AppLocale
}): ComposedEmail {
  const locale = options.locale ?? DEFAULT_LOCALE
  const appName = appNameOf(locale)
  const safeResetUrl = escapeHtml(options.resetUrl)

  const subject = deliveryMessage(locale, 'reset.subject', { appName })

  return {
    subject,
    text: deliveryMessage(locale, 'reset.text', {
      appName,
      name: options.fullName,
      resetUrl: options.resetUrl,
    }),
    html: htmlDocument(
      locale,
      subject,
      `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; background: #ffffff;">
          <!-- Header -->
          <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
            <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${escapeHtml(appName)}</h1>
          </div>

          <!-- Body -->
          <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
            <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">${escapeHtml(deliveryMessage(locale, 'reset.greeting', { name: options.fullName }))}</p>
            <p style="color: #64748b; font-size: 15px; margin: 0 0 28px 0;">
              ${escapeHtml(deliveryMessage(locale, 'reset.intro'))}
            </p>

            <!-- CTA Button -->
            <div style="text-align: center; margin-bottom: 28px;">
              <a href="${safeResetUrl}" style="display: inline-block; background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); color: #ffffff; font-size: 15px; font-weight: 600; padding: 14px 36px; border-radius: 10px; text-decoration: none;">
                ${escapeHtml(deliveryMessage(locale, 'reset.cta'))}
              </a>
            </div>

            <!-- Timer badge -->
            <div style="text-align: center; margin-bottom: 28px;">
              <span style="display: inline-block; background: #fef3c7; color: #92400e; font-size: 13px; font-weight: 600; padding: 6px 16px; border-radius: 20px;">
                ${escapeHtml(deliveryMessage(locale, 'reset.expires'))}
              </span>
            </div>

            <!-- Divider -->
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />

            <p style="color: #94a3b8; font-size: 13px; margin: 0; line-height: 1.5;">
              ${escapeHtml(deliveryMessage(locale, 'reset.ignore'))}
            </p>

            <!-- Fallback link -->
            <p style="color: #94a3b8; font-size: 12px; margin: 16px 0 0 0; line-height: 1.5; word-break: break-all;">
              ${escapeHtml(deliveryMessage(locale, 'reset.fallback'))}<br />
              <a href="${safeResetUrl}" style="color: #3b82f6; text-decoration: underline;">${safeResetUrl}</a>
            </p>
          </div>

          <!-- Footer -->
          <div style="text-align: center; padding: 20px 24px;">
            <p style="color: #cbd5e1; font-size: 12px; margin: 0;">
              ${escapeHtml(footerOf(locale))}
            </p>
          </div>
        </div>
      `,
    ),
  }
}

/**
 * The reset of the password of a staff member.
 *
 * The message is written in the language of the recovery flow of that staff
 * member, or Arabic.
 */
export function composeStaffResetEmail(options: {
  fullName: string
  companyName: string
  resetUrl: string
  locale?: AppLocale
}): ComposedEmail {
  const locale = options.locale ?? DEFAULT_LOCALE
  const appName = appNameOf(locale)
  const safeCompanyName = escapeHtml(options.companyName)
  const safeSubjectCompanyName = options.companyName.replace(/[\r\n]+/g, ' ')
  const safeResetUrl = escapeHtml(options.resetUrl)

  const subject = deliveryMessage(locale, 'staffReset.subject', {
    companyName: safeSubjectCompanyName,
  })

  return {
    subject,
    text: deliveryMessage(locale, 'staffReset.text', {
      appName,
      name: options.fullName,
      companyName: options.companyName,
      resetUrl: options.resetUrl,
    }),
    html: htmlDocument(
      locale,
      subject,
      `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; background: #ffffff;">
          <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
            <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${safeCompanyName}</h1>
            <p style="color: rgba(255,255,255,0.7); font-size: 13px; margin: 8px 0 0 0;">${escapeHtml(deliveryMessage(locale, 'staffReset.poweredBy', { appName }))}</p>
          </div>
          <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
            <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">${escapeHtml(deliveryMessage(locale, 'staffReset.greeting', { name: options.fullName }))}</p>
            <p style="color: #64748b; font-size: 15px; margin: 0 0 28px 0;">
              ${escapeHtml(deliveryMessage(locale, 'staffReset.intro'))}
            </p>
            <div style="text-align: center; margin-bottom: 28px;">
              <a href="${safeResetUrl}" style="display: inline-block; background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); color: #ffffff; font-size: 15px; font-weight: 600; padding: 14px 36px; border-radius: 10px; text-decoration: none;">
                ${escapeHtml(deliveryMessage(locale, 'staffReset.cta'))}
              </a>
            </div>
            <div style="text-align: center; margin-bottom: 28px;">
              <span style="display: inline-block; background: #fef3c7; color: #92400e; font-size: 13px; font-weight: 600; padding: 6px 16px; border-radius: 20px;">
                ${escapeHtml(deliveryMessage(locale, 'staffReset.expires'))}
              </span>
            </div>
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
            <p style="color: #94a3b8; font-size: 13px; margin: 0; line-height: 1.5;">
              ${escapeHtml(deliveryMessage(locale, 'staffReset.ignore'))}
            </p>
            <p style="color: #94a3b8; font-size: 12px; margin: 16px 0 0 0; line-height: 1.5; word-break: break-all;">
              ${escapeHtml(deliveryMessage(locale, 'staffReset.fallback'))}<br />
              <a href="${safeResetUrl}" style="color: #3b82f6; text-decoration: underline;">${safeResetUrl}</a>
            </p>
          </div>
          <div style="text-align: center; padding: 20px 24px;">
            <p style="color: #cbd5e1; font-size: 12px; margin: 0;">
              ${escapeHtml(footerOf(locale))}
            </p>
          </div>
        </div>
      `,
    ),
  }
}

/**
 * The notice that the password of a linked login is reset from the account.
 *
 * The message carries no staff reset token: the password of a linked login
 * belongs to the account, and the notice points to the account page.
 */
export function composeLinkedAccountEmail(options: {
  fullName: string
  companyName: string
  accountResetUrl: string
  locale?: AppLocale
}): ComposedEmail {
  const locale = options.locale ?? DEFAULT_LOCALE
  const safeSubjectCompanyName = options.companyName.replace(/[\r\n]+/g, ' ')
  const safeUrl = escapeHtml(options.accountResetUrl)

  const subject = deliveryMessage(locale, 'linkedAccount.subject', {
    companyName: safeSubjectCompanyName,
  })

  return {
    subject,
    text: deliveryMessage(locale, 'linkedAccount.text', {
      name: options.fullName,
      companyName: options.companyName,
      resetUrl: options.accountResetUrl,
    }),
    html: htmlDocument(
      locale,
      subject,
      `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto;">
        <p style="color: #334155; font-size: 16px;">${escapeHtml(deliveryMessage(locale, 'linkedAccount.greeting', { name: options.fullName }))}</p>
        <p style="color: #64748b; font-size: 15px;">
          ${escapeHtml(deliveryMessage(locale, 'linkedAccount.body', { companyName: options.companyName }))}
        </p>
        <p><a href="${safeUrl}" style="color: #3b82f6;">${safeUrl}</a></p>
        <p style="color: #94a3b8; font-size: 13px;">${escapeHtml(deliveryMessage(locale, 'linkedAccount.ignore'))}</p>
      </div>
    `,
    ),
  }
}
