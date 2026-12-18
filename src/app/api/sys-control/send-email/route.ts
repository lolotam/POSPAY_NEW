import { NextRequest, NextResponse } from 'next/server'
import { validateAdminSessionWithRefresh, withRateLimit, adminRateLimitKey, SEND_EMAIL_LIMIT, logAdminAction } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { sendSystemEmail } from '@/lib/email/system-email'
import { validateBody } from '@/lib/validation/helpers'
import { sysSendEmailSchema } from '@/lib/validation/schemas/sys-control'

export async function POST(request: NextRequest) {
  const session = await validateAdminSessionWithRefresh()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  // After the session check and keyed on the admin, so neither unauthenticated callers nor
  // other users behind the same IP can burn this admin's quota
  const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/send-email', SEND_EMAIL_LIMIT)
  if (rateLimited) return rateLimited

  const parsed = await validateBody(request, sysSendEmailSchema)
  if (!parsed.success) return parsed.response
  const { to, subject, html, text } = parsed.data

  try {
    const result = await sendSystemEmail({
      to,
      subject,
      html: html || `<p>${text}</p>`,
      text,
    })

    // Recipient and subject only; the message body is never stored. Logged after the send succeeded
    await logAdminAction({
      superAdminId: session.superAdminId,
      action: 'create',
      resource: 'system_email',
      details: { event: 'system_email_sent', to, subject },
    })

    return NextResponse.json({
      success: true,
      dev: result.dev || false,
      messageId: 'messageId' in result ? result.messageId : undefined,
    })
  } catch (error) {
    logError('api/sys-control/send-email', error)
    return NextResponse.json(
      { error: 'Failed to send email', code: 'EMAIL_SEND_FAILED' },
      { status: 500 }
    )
  }
}
