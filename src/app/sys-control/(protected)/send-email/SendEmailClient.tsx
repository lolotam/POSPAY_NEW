'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { adminError, type AdminTranslations } from '@/app/sys-control/translations'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Code, FileText } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { Card } from '@/components/pospay/Card'
import { PageTabs } from '@/components/pospay/PageTabs'
import { CONTACT_EMAILS } from '@/lib/config/contact'
import { cn } from '@/lib/utils'

function getTemplateContent(template: string, t: AdminTranslations, date: string, dir: string): { subject: string; html: string; text: string } {
  const appName = t('pospaySystem')

  switch (template) {
    case 'test-plain':
      return {
        subject: t('testEmailSubject', { app: appName }),
        html: '',
        text: t('testEmailPlain', { app: appName, date }),
      }
    case 'test-html':
      return {
        subject: t('testEmailSubject', { app: appName }),
        text: '',
        html: `
<div dir="${dir}" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto;">
  <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
    <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${appName}</h1>
  </div>
  <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
    <h2 style="color: #1e293b; font-size: 20px; margin: 0 0 16px 0;">${t('testEmailHeading')}</h2>
    <p style="color: #64748b; font-size: 15px; margin: 0 0 24px 0;">
      ${t('testEmailBody')}
    </p>
    <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
      <p style="color: #166534; font-size: 14px; margin: 0; font-weight: 600;">${t('testEmailDelivered')}</p>
    </div>
    <p style="color: #94a3b8; font-size: 13px; margin: 0;">
      ${t('testEmailSentAt', { date })}
    </p>
  </div>
</div>`,
      }
    case 'otp':
      return {
        subject: t('otpSubject', { app: appName }),
        text: t('otpPlain'),
        html: `
<div dir="${dir}" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto;">
  <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
    <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${appName}</h1>
  </div>
  <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
    <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">${t('emailGreeting')}</p>
    <p style="color: #64748b; font-size: 15px; margin: 0 0 28px 0;">${t('otpTestNotice')}</p>
    <div style="text-align: center; margin-bottom: 28px;">
      <table dir="ltr" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
        <tr>
          ${['1','2','3','4','5'].map(d => `<td style="padding: 0 4px;"><div style="width: 52px; height: 64px; background: #f1f5f9; border: 2px solid #e2e8f0; border-radius: 10px; font-size: 28px; font-weight: 700; color: #1e40af; line-height: 64px; text-align: center;">${d}</div></td>`).join('')}
        </tr>
      </table>
    </div>
    <div style="text-align: center; margin-bottom: 28px;">
      <span style="display: inline-block; background: #fef3c7; color: #92400e; font-size: 13px; font-weight: 600; padding: 6px 16px; border-radius: 20px;">${t('otpExpires')}</span>
    </div>
    <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 12px; text-align: center;">
      <p style="color: #991b1b; font-size: 13px; margin: 0; font-weight: 600;">${t('otpWarning')}</p>
    </div>
  </div>
</div>`,
      }
    case 'invite':
      return {
        subject: t('inviteSubject', { app: appName }),
        text: t('invitePlain', { app: appName }),
        html: `
<div dir="${dir}" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto;">
  <div style="background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
    <h1 style="color: #ffffff; font-size: 24px; font-weight: 700; margin: 0;">${appName}</h1>
  </div>
  <div style="padding: 40px 32px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px;">
    <p style="color: #334155; font-size: 16px; margin: 0 0 8px 0;">${t('emailGreeting')}</p>
    <p style="color: #64748b; font-size: 15px; margin: 0 0 24px 0;">${t('inviteBody')}</p>
    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 28px;">
      <table cellpadding="0" cellspacing="0" border="0" style="width: 100%;">
        <tr>
          <td style="width: 44px; vertical-align: top;">
            <div style="width: 40px; height: 40px; background: #dbeafe; border-radius: 8px; text-align: center; line-height: 40px; font-size: 18px; font-weight: 700; color: #1e40af;">T</div>
          </td>
          <td style="padding-inline-start: 12px; vertical-align: top;">
            <div style="font-size: 15px; font-weight: 600; color: #1e293b;">${t('testCompany')}</div>
            <div style="font-size: 13px; color: #64748b; margin-top: 2px;">${t('testManagerRole')}</div>
          </td>
        </tr>
      </table>
    </div>
    <div style="text-align: center; margin-bottom: 28px;">
      <a href="#" style="display: inline-block; background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); color: #ffffff; font-size: 15px; font-weight: 600; padding: 14px 36px; border-radius: 10px; text-decoration: none;">${t('acceptInvitation')}</a>
    </div>
    <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 12px; text-align: center;">
      <p style="color: #991b1b; font-size: 13px; margin: 0; font-weight: 600;">${t('inviteWarning')}</p>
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
  const t = useTranslations('sysControl')
  const formatting = useFormatting()

  const EMAIL_TEMPLATES = [
    { label: t('customBlank'), value: 'custom' },
    { label: t('testPlainText'), value: 'test-plain' },
    { label: t('testHtmlStyled'), value: 'test-html' },
    { label: t('otpSimulation'), value: 'otp' },
    { label: t('inviteSimulation'), value: 'invite' },
  ]

  const CONTENT_TABS = [
    { value: 'html', label: 'HTML', icon: Code },
    { value: 'text', label: t('plainText'), icon: FileText },
  ]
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
    const content = getTemplateContent(value, t, formatting.formatDateTime(new Date()), formatting.context.locale === 'ar' ? 'rtl' : 'ltr')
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
        setResult({ success: false, error: adminError(t, data, 'failedToSend') })
      }
    } catch {
      setResult({ success: false, error: t('networkError') })
    } finally {
      setSending(false)
    }
  }

  const canSend = to && subject && (html || text)

  return (
    <div className="flex flex-col gap-[24px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">{t('sendTestEmail')}</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
          {t('testSystemEmailDeliveryViaResendPrimaryOrBrevo')}{' '}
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
                {t('template')}
              </label>
              <select
                id="email-template"
                value={template}
                onChange={(e) => handleTemplateChange(e.target.value)}
                className="min-h-[44px] w-full rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg"
              >
                {EMAIL_TEMPLATES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>

            {/* To */}
            <div>
              <label htmlFor="email-to" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                {t('toLabel')}
              </label>
              <Input
                id="email-to"
                type="email"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder={t('recipientExampleCom')}
                className="min-h-[44px]"
              />
            </div>

            {/* Subject */}
            <div>
              <label htmlFor="email-subject" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                {t('subject')}
              </label>
              <Input
                id="email-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={t('emailSubject')}
                className="min-h-[44px]"
              />
            </div>

            {/* Content mode toggle */}
            <div>
              <div className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">{t('content')}</div>
              <PageTabs
                tabs={CONTENT_TABS}
                ariaLabel={t('content')}
                value={contentMode}
                onValueChange={(value) => setContentMode(value as 'html' | 'text')}
                panels={{
                  html: (
                    <Textarea
                      aria-label={t('htmlContent')}
                      value={html}
                      onChange={(e) => setHtml(e.target.value)}
                      placeholder={t.raw('h1HelloH1PYourEmailContentHereP')}
                      rows={12}
                      className="w-full font-mono"
                    />
                  ),
                  text: (
                    <Textarea
                      aria-label={t('plainTextContent')}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder={t('plainTextEmailContent')}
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
                className="min-h-[44px]"
                disabled={!canSend || sending}
                onClick={() => { void handleSend() }}
              >
                {sending ? t('sending') : t('sendEmail')}
              </Button>
              {contentMode === 'html' && html && (
                <Button
                  data-variant="secondary"
                  className="min-h-[44px]"
                  onClick={() => setShowPreview(!showPreview)}
                >
                  {showPreview ? t('hidePreview') : t('preview')}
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
                    <p className="text-pp-sm font-medium text-pp-success">{t('emailSentSuccessfully')}</p>
                    {result.messageId && (
                      <p className="mt-[4px] text-pp-xs text-pp-success">
                        {t('messageId')} <bdi dir="ltr">{result.messageId}</bdi>
                      </p>
                    )}
                    {result.dev && (
                      <p className="mt-[4px] text-pp-xs text-pp-warning">
                        {t('devModeLoggedToConsoleNoEmailProviderConfigured')}
                      </p>
                    )}
                  </div>
                ) : (
                  <div>
                    <p className="text-pp-sm font-medium text-pp-danger">{t('failedToSend')}</p>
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
            <h2 className="text-pp-sm font-medium text-pp-fg">{t('emailPreview')}</h2>
          </div>
          <div className="p-[16px]">
            {contentMode === 'html' && html ? (
              <div className="overflow-hidden rounded-pp-md border border-pp-border">
                <div className="border-b border-pp-border bg-pp-surface-2 px-[16px] py-[8px]">
                  <p className="text-pp-xs text-pp-fg-muted">
                    {t.rich('emailFrom', { email: '<' + CONTACT_EMAILS.noreply + '>', address: (chunks) => <bdi dir="ltr">{chunks}</bdi> })}
                  </p>
                  <p className="text-pp-xs text-pp-fg-muted">
                    {t('to')} <bdi dir="ltr">{to || t('notSet')}</bdi>
                  </p>
                  <p className="text-pp-xs font-medium text-pp-fg">{subject || t('noSubject')}</p>
                </div>
                <iframe
                  srcDoc={html}
                  className="h-[500px] w-full border-0"
                  sandbox=""
                  title={t('emailPreviewLabel')}
                />
              </div>
            ) : contentMode === 'text' && text ? (
              <div className="overflow-hidden rounded-pp-md border border-pp-border">
                <div className="border-b border-pp-border bg-pp-surface-2 px-[16px] py-[8px]">
                  <p className="text-pp-xs text-pp-fg-muted">
                    {t.rich('emailFrom', { email: '<' + CONTACT_EMAILS.noreply + '>', address: (chunks) => <bdi dir="ltr">{chunks}</bdi> })}
                  </p>
                  <p className="text-pp-xs text-pp-fg-muted">
                    {t('to')} <bdi dir="ltr">{to || t('notSet')}</bdi>
                  </p>
                  <p className="text-pp-xs font-medium text-pp-fg">{subject || t('noSubject')}</p>
                </div>
                <pre className="whitespace-pre-wrap p-[16px] font-sans text-pp-sm text-pp-fg">{text}</pre>
              </div>
            ) : (
              <div className="flex h-[256px] items-center justify-center text-pp-sm text-pp-fg-muted">
                {t('selectATemplateOrWriteContentToPreview')}
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  )
}
