import { NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { validateBody } from '@/lib/validation/helpers'
import { contactFormSchema } from '@/lib/validation/schemas/public'
import { CONTACT_EMAILS } from '@/lib/config/contact'
import { checkRateLimit, recordRateLimitAttempt, CONTACT_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'

// --- HTML escaping ---
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function POST(request: Request) {
  try {
    // Rate limiting by IP
    const headersList = await headers()
    const ip = getClientIp((name) => headersList.get(name)) || 'unknown'

    const rateLimitResult = await checkRateLimit(ip, CONTACT_RATE_LIMIT)
    if (rateLimitResult.limited) {
      return NextResponse.json(
        { error: 'Too many submissions. Please try again later.' },
        { status: 429 }
      )
    }

    await recordRateLimitAttempt(ip, CONTACT_RATE_LIMIT)

    const parsed = await validateBody(request, contactFormSchema)
    if (!parsed.success) return parsed.response
    const { name, email, message, company, businessType } = parsed.data

    // Escape all user inputs for safe HTML insertion
    const safeName = escapeHtml(name.trim())
    const safeEmail = escapeHtml(email.trim())
    const safeMessage = escapeHtml(message.trim())
    const safeCompany = company ? escapeHtml(String(company).trim()) : ''
    const safeBusinessType = businessType ? escapeHtml(String(businessType).trim()) : ''

    // If Resend API key is configured, send email
    const resendKey = process.env.RESEND_API_KEY
    if (resendKey) {
      const emailFrom = CONTACT_EMAILS.noreply
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: emailFrom,
          to: CONTACT_EMAILS.hello,
          subject: `Contact Form: ${safeName}${safeCompany ? ` (${safeCompany})` : ''}`,
          html: `
            <h2>New Contact Form Submission</h2>
            <p><strong>Name:</strong> ${safeName}</p>
            <p><strong>Email:</strong> ${safeEmail}</p>
            ${safeCompany ? `<p><strong>Company:</strong> ${safeCompany}</p>` : ''}
            ${safeBusinessType ? `<p><strong>Business Type:</strong> ${safeBusinessType}</p>` : ''}
            <hr />
            <p><strong>Message:</strong></p>
            <p>${safeMessage.replace(/\n/g, '<br />')}</p>
          `,
          reply_to: email.trim(),
        }),
      })
    } else {
      // Log to console when no email provider configured
      console.log('[Contact Form]', { name, email, company, businessType, message })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Contact form error:', error)
    return NextResponse.json({ error: 'Failed to process contact form' }, { status: 500 })
  }
}
