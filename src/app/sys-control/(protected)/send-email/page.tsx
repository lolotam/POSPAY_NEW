'use client'

import { useState } from 'react'
import { Code, FileText } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { Card } from '@/components/pospay/Card'
import { PageTabs } from '@/components/pospay/PageTabs'
import { CONTACT_EMAILS } from '@/lib/config/contact'
import { cn } from '@/lib/utils'

const EMAIL_TEMPLATES = [
  { label: 'Custom (blank)', value: 'custom' },
  { label: 'Test - Plain text', value: 'test-plain' },
  { label: 'Test - HTML styled', value: 'test-html' },
  { label: 'OTP simulation', value: 'otp' },
  { label: 'Invite simulation', value: 'invite' },
]

const CONTENT_TABS = [
  { value: 'html', label: 'HTML', icon: Code },
  { value: 'text', label: 'Plain Text', icon: FileText },
]

function getTemplateContent(template: string): { subject: string; html: string; text: string } {
  const appName = 'Retail Smart POS'

  switch (template) {
    case 'test-plain':
      return {
        subject: `Test Email from ${appName}`,
        html: '',
        text: `This is a test email from ${appName} system admin panel.\n\nIf you received this, your email configuration is working correctly.\n\nSent at: ${new Date().toISOString()}`,
      }
    case 'test-html':
      return {
        subject: `Test Email from ${appName}`,
        text: '',
        html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto;">
  <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
    <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${appName}</h1>
  </div>
  <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
    <h2 style="color: #1e293b; font-size: 20px; margin: 0 0 16px 0;">Email Configuration Test</h2>
    <p style="color: #64748b; font-size: 15px; margin: 0 0 24px 0;">
      This is a test email sent from the system admin panel. If you're reading this, your Resend email configuration is working correctly.
    </p>
    <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
      <p style="color: #166534; font-size: 14px; margin: 0; font-weight: 600;">Status: Email delivered successfully</p>
    </div>
    <p style="color: #94a3b8; font-size: 13px; margin: 0;">
      Sent at: ${new Date().toISOString()}
    </p>
  </div>
</div>`,
      }
    case 'otp':
      return {
        subject: `12345 is your verification code - ${appName}`,
        text: `Your verification code is: 12345\n\nThis code expires in 10 minutes.\n\nThis is a TEST - not a real OTP.`,
        html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto;">
  <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
    <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${appName}</h1>
  </div>
  <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
    <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">Hi there,</p>
    <p style="color: #64748b; font-size: 15px; margin: 0 0 28px 0;">This is a <strong>TEST</strong> OTP email. Not a real verification code.</p>
    <div style="text-align: center; margin-bottom: 28px;">
      <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
        <tr>
          ${['1','2','3','4','5'].map(d => `<td style="padding: 0 4px;"><div style="width: 52px; height: 64px; background: #f1f5f9; border: 2px solid #e2e8f0; border-radius: 10px; font-size: 28px; font-weight: 700; color: #1e40af; line-height: 64px; text-align: center;">${d}</div></td>`).join('')}
        </tr>
      </table>
    </div>
    <div style="text-align: center; margin-bottom: 28px;">
      <span style="display: inline-block; background: #fef3c7; color: #92400e; font-size: 13px; font-weight: 600; padding: 6px 16px; border-radius: 20px;">Expires in 10 minutes</span>
    </div>
    <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 12px; text-align: center;">
      <p style="color: #991b1b; font-size: 13px; margin: 0; font-weight: 600;">TEST EMAIL - This is not a real verification code</p>
    </div>
  </div>
</div>`,
      }
    case 'invite':
      return {
        subject: `You've been invited to join Test Company - ${appName}`,
        text: `Hi there,\n\nAdmin has invited you to join Test Company as a manager on ${appName}.\n\nThis is a TEST invite email.`,
        html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto;">
  <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
    <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${appName}</h1>
  </div>
  <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
    <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">Hi there,</p>
    <p style="color: #64748b; font-size: 15px; margin: 0 0 24px 0;"><strong>Admin</strong> has invited you to join <strong>Test Company</strong> as a <strong>Manager</strong>.</p>
    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 28px;">
      <table cellpadding="0" cellspacing="0" border="0" style="width: 100%;">
        <tr>
          <td style="width: 44px; vertical-align: top;">
            <div style="width: 40px; height: 40px; background: #dbeafe; border-radius: 8px; text-align: center; line-height: 40px; font-size: 18px; font-weight: 700; color: #1e40af;">T</div>
          </td>
          <td style="padding-left: 12px; vertical-align: top;">
            <div style="font-size: 15px; font-weight: 600; color: #1e293b;">Test Company</div>
            <div style="font-size: 13px; color: #64748b; margin-top: 2px;">Role: Manager</div>
          </td>
        </tr>
      </table>
    </div>
    <div style="text-align: center; margin-bottom: 28px;">
      <a href="#" style="display: inline-block; background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); color: #ffffff; font-size: 15px; font-weight: 600; padding: 14px 36px; border-radius: 10px; text-decoration: none;">Accept Invitation</a>
    </div>
    <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 12px; text-align: center;">
      <p style="color: #991b1b; font-size: 13px; margin: 0; font-weight: 600;">TEST EMAIL - This is not a real invitation</p>
    </div>
  </div>
</div>`,
      }
    default:
      return { subject: '', html: '', text: '' }
  }
}

type SendResult = {
  success: boolean
  dev?: boolean
  messageId?: string
  error?: string
}

export default function SendEmailPage() {
  const [to, setTo] = useState('')
  const [subject, setSubject] = useState('')
  const [contentMode, setContentMode] = useState<'html' | 'text'>('html')
  const [html, setHtml] = useState('')
  const [text, setText] = useState('')
  const [template, setTemplate] = useState('custom')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<SendResult | null>(null)
  const [showPreview, setShowPreview] = useState(false)

  function handleTemplateChange(value: string) {
    setTemplate(value)
    if (value === 'custom') return
    const content = getTemplateContent(value)
    setSubject(content.subject)
    if (content.html) {
      setContentMode('html')
      setHtml(content.html)
      setText(content.text)
    } else {
      setContentMode('text')
      setText(content.text)
      setHtml('')
    }
  }

  async function handleSend() {
    if (!to || !subject || (!html && !text)) return

    setSending(true)
    setResult(null)

    try {
      const res = await fetch('/api/sys-control/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to,
          subject,
          html: contentMode === 'html' ? html : undefined,
          text: contentMode === 'text' ? text : undefined,
        }),
      })

      const data = await res.json()
      if (res.ok) {
        setResult(data)
      } else {
        setResult({ success: false, error: data.error })
      }
    } catch {
      setResult({ success: false, error: 'Network error' })
    } finally {
      setSending(false)
    }
  }

  const canSend = to && subject && (html || text)

  return (
    <div className="flex flex-col gap-[24px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">Send Test Email</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
          Test system email delivery via Resend (primary) or Brevo (fallback).
          Emails are sent from{' '}
          <code className="rounded-pp-sm bg-pp-surface-2 px-[6px] py-[2px] text-pp-xs text-pp-fg-soft">
            <bdi dir="ltr">{CONTACT_EMAILS.noreply}</bdi>
          </code>
        </p>
      </div>

      <div className="grid grid-cols-1 gap-[24px] xl:grid-cols-2">
        {/* Form */}
        <Card>
          <div className="space-y-[16px]">
            {/* Template selector */}
            <div>
              <label htmlFor="email-template" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                Template
              </label>
              <select
                id="email-template"
                value={template}
                onChange={(e) => handleTemplateChange(e.target.value)}
                className="min-h-[44px] w-full rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg xl:min-h-0"
              >
                {EMAIL_TEMPLATES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>

            {/* To */}
            <div>
              <label htmlFor="email-to" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                To
              </label>
              <Input
                id="email-to"
                type="email"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="recipient@example.com"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>

            {/* Subject */}
            <div>
              <label htmlFor="email-subject" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                Subject
              </label>
              <Input
                id="email-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Email subject"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>

            {/* Content mode toggle */}
            <div>
              <div className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">Content</div>
              <PageTabs
                tabs={CONTENT_TABS}
                ariaLabel="Content"
                value={contentMode}
                onValueChange={(value) => setContentMode(value as 'html' | 'text')}
                panels={{
                  html: (
                    <Textarea
                      aria-label="HTML content"
                      value={html}
                      onChange={(e) => setHtml(e.target.value)}
                      placeholder="<h1>Hello</h1><p>Your email content here...</p>"
                      rows={12}
                      className="w-full font-mono"
                    />
                  ),
                  text: (
                    <Textarea
                      aria-label="Plain text content"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Plain text email content..."
                      rows={12}
                      className="w-full"
                    />
                  ),
                }}
              />
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-[12px] pt-[8px]">
              <Button
                data-variant="primary"
                className="min-h-[44px] xl:min-h-0"
                disabled={!canSend || sending}
                onClick={() => { void handleSend() }}
              >
                {sending ? 'Sending...' : 'Send Email'}
              </Button>
              {contentMode === 'html' && html && (
                <Button
                  data-variant="secondary"
                  className="min-h-[44px] xl:min-h-0"
                  onClick={() => setShowPreview(!showPreview)}
                >
                  {showPreview ? 'Hide Preview' : 'Preview'}
                </Button>
              )}
            </div>

            {/* Result */}
            {result && (
              <div
                className={cn(
                  'rounded-pp-md border p-[16px]',
                  result.success
                    ? 'border-pp-success bg-pp-success-soft'
                    : 'border-pp-danger bg-pp-danger-soft',
                )}
              >
                {result.success ? (
                  <div>
                    <p className="text-pp-sm font-medium text-pp-success">Email sent successfully</p>
                    {result.messageId && (
                      <p className="mt-[4px] text-pp-xs text-pp-success">
                        Message ID: <bdi dir="ltr">{result.messageId}</bdi>
                      </p>
                    )}
                    {result.dev && (
                      <p className="mt-[4px] text-pp-xs text-pp-warning">
                        Dev mode: logged to console (no email provider configured)
                      </p>
                    )}
                  </div>
                ) : (
                  <div>
                    <p className="text-pp-sm font-medium text-pp-danger">Failed to send</p>
                    <p className="mt-[4px] text-pp-xs text-pp-danger">{result.error}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Preview panel */}
        <Card className="p-0">
          <div className="border-b border-pp-border p-[16px]">
            <h2 className="text-pp-sm font-medium text-pp-fg">Email Preview</h2>
          </div>
          <div className="p-[16px]">
            {contentMode === 'html' && html ? (
              <div className="overflow-hidden rounded-pp-md border border-pp-border">
                <div className="border-b border-pp-border bg-pp-surface-2 px-[16px] py-[8px]">
                  <p className="text-pp-xs text-pp-fg-muted">
                    From: Retail Smart POS &lt;<bdi dir="ltr">{CONTACT_EMAILS.noreply}</bdi>&gt;
                  </p>
                  <p className="text-pp-xs text-pp-fg-muted">
                    To: <bdi dir="ltr">{to || '(not set)'}</bdi>
                  </p>
                  <p className="text-pp-xs font-medium text-pp-fg">{subject || '(no subject)'}</p>
                </div>
                <iframe
                  srcDoc={html}
                  className="h-[500px] w-full border-0"
                  sandbox=""
                  title="Email preview"
                />
              </div>
            ) : contentMode === 'text' && text ? (
              <div className="overflow-hidden rounded-pp-md border border-pp-border">
                <div className="border-b border-pp-border bg-pp-surface-2 px-[16px] py-[8px]">
                  <p className="text-pp-xs text-pp-fg-muted">
                    From: Retail Smart POS &lt;<bdi dir="ltr">{CONTACT_EMAILS.noreply}</bdi>&gt;
                  </p>
                  <p className="text-pp-xs text-pp-fg-muted">
                    To: <bdi dir="ltr">{to || '(not set)'}</bdi>
                  </p>
                  <p className="text-pp-xs font-medium text-pp-fg">{subject || '(no subject)'}</p>
                </div>
                <pre className="whitespace-pre-wrap p-[16px] font-sans text-pp-sm text-pp-fg">{text}</pre>
              </div>
            ) : (
              <div className="flex h-[256px] items-center justify-center text-pp-sm text-pp-fg-muted">
                Select a template or write content to preview
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  )
}
