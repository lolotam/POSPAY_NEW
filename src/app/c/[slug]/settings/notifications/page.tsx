'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { SendMessageModal } from '@/components/notifications'

interface UsageStats {
  sms: {
    sentToday: number
    sentThisMonth: number
    dailyLimit: number
    monthlyLimit: number
  }
  email: {
    sentToday: number
    sentThisMonth: number
    dailyLimit: number
    monthlyLimit: number
  }
}

function NotificationsPageInner() {
  const formatting = useFormatting()
  const t = useTranslations('notificationSettings')
  const params = useParams()
  const basePath = `/c/${params.slug}`
  const [smsEnabled, setSmsEnabled] = useState(false)
  const [emailEnabled, setEmailEnabled] = useState(false)
  const [usage, setUsage] = useState<UsageStats | null>(null)
  const [, setLoading] = useState(true)
  const [showSendModal, setShowSendModal] = useState(false)
  const [defaultChannel, setDefaultChannel] = useState<'sms' | 'email'>('sms')

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    try {
      const [smsRes, emailRes, usageRes] = await Promise.all([
        fetch('/api/sms-settings'),
        fetch('/api/email-settings'),
        fetch('/api/notification-usage'),
      ])

      if (smsRes.ok) {
        const data = await smsRes.json()
        setSmsEnabled(data.isEnabled)
      }

      if (emailRes.ok) {
        const data = await emailRes.json()
        setEmailEnabled(data.isEnabled)
      }

      if (usageRes.ok) {
        const usageData = await usageRes.json()
        setUsage(usageData)
      } else {
        setUsage({
          sms: { sentToday: 0, sentThisMonth: 0, dailyLimit: 500, monthlyLimit: 10000 },
          email: { sentToday: 0, sentThisMonth: 0, dailyLimit: 500, monthlyLimit: 10000 },
        })
      }
    } catch (error) {
      console.error('Failed to fetch settings:', error)
      setUsage({
        sms: { sentToday: 0, sentThisMonth: 0, dailyLimit: 500, monthlyLimit: 10000 },
        email: { sentToday: 0, sentThisMonth: 0, dailyLimit: 500, monthlyLimit: 10000 },
      })
    } finally {
      setLoading(false)
    }
  }

  const handleQuickSend = (channel: 'sms' | 'email') => {
    setDefaultChannel(channel)
    setShowSendModal(true)
  }

  const getUsagePercentage = (used: number, limit: number) => {
    return Math.min((used / limit) * 100, 100)
  }

  const getUsageColor = (percentage: number) => {
    if (percentage >= 90) return 'bg-pp-danger'
    if (percentage >= 70) return 'bg-pp-warning'
    return 'bg-pp-info'
  }

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-pp-fg">{t('center.title')}</h1>
        <p className="text-pp-fg-muted mt-1">{t('center.subtitle')}</p>
      </div>

      {/* Quick Links */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link href={`${basePath}/settings/notifications/sms`}>
          <Card className="p-4 bg-pp-surface border-pp-border hover:border-pp-accent transition-colors cursor-pointer">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-pp-info-soft rounded">
                <svg className="w-6 h-6 text-pp-info" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                </svg>
              </div>
              <div>
                <h3 className="font-medium text-pp-fg">{t('center.smsCard.title')}</h3>
                <p className="text-sm text-pp-fg-muted">
                  {smsEnabled ? (
                    <span className="text-pp-success">{t('center.smsCard.enabled')}</span>
                  ) : (
                    <span className="text-pp-fg-muted">{t('center.smsCard.notConfigured')}</span>
                  )}
                </p>
              </div>
            </div>
          </Card>
        </Link>

        <Link href={`${basePath}/settings/notifications/email`}>
          <Card className="p-4 bg-pp-surface border-pp-border hover:border-pp-accent transition-colors cursor-pointer">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-pp-info-soft rounded">
                <svg className="w-6 h-6 text-pp-info" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </div>
              <div>
                <h3 className="font-medium text-pp-fg">{t('center.emailCard.title')}</h3>
                <p className="text-sm text-pp-fg-muted">
                  {emailEnabled ? (
                    <span className="text-pp-success">{t('center.emailCard.enabled')}</span>
                  ) : (
                    <span className="text-pp-fg-muted">{t('center.emailCard.notConfigured')}</span>
                  )}
                </p>
              </div>
            </div>
          </Card>
        </Link>

        <Link href={`${basePath}/settings/notifications/templates`}>
          <Card className="p-4 bg-pp-surface border-pp-border hover:border-pp-accent transition-colors cursor-pointer">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-pp-success-soft rounded">
                <svg className="w-6 h-6 text-pp-success" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <div>
                <h3 className="font-medium text-pp-fg">{t('center.templatesCard.title')}</h3>
                <p className="text-sm text-pp-fg-muted">{t('center.templatesCard.subtitle')}</p>
              </div>
            </div>
          </Card>
        </Link>

        <Link href={`${basePath}/settings/notifications/logs`}>
          <Card className="p-4 bg-pp-surface border-pp-border hover:border-pp-accent transition-colors cursor-pointer">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-pp-warning-soft rounded">
                <svg className="w-6 h-6 text-pp-warning" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
              </div>
              <div>
                <h3 className="font-medium text-pp-fg">{t('center.logsCard.title')}</h3>
                <p className="text-sm text-pp-fg-muted">{t('center.logsCard.subtitle')}</p>
              </div>
            </div>
          </Card>
        </Link>
      </div>

      {/* Usage Overview */}
      {usage && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* SMS Usage */}
          <Card className="p-4 bg-pp-surface border-pp-border">
            <h3 className="font-medium text-pp-fg mb-4">{t('center.usage.smsTitle')}</h3>
            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-sm text-pp-fg-soft mb-1">
                  <span>{t('center.usage.monthly', { used: formatting.formatCount(usage.sms.sentThisMonth), limit: formatting.formatCount(usage.sms.monthlyLimit) })}</span>
                  <span>{formatting.formatPercent(getUsagePercentage(usage.sms.sentThisMonth, usage.sms.monthlyLimit), { maximumFractionDigits: 0 })}</span>
                </div>
                <div className="w-full bg-pp-surface-3 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full ${getUsageColor(getUsagePercentage(usage.sms.sentThisMonth, usage.sms.monthlyLimit))}`}
                    style={{ width: `${getUsagePercentage(usage.sms.sentThisMonth, usage.sms.monthlyLimit)}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-sm text-pp-fg-soft mb-1">
                  <span>{t('center.usage.daily', { used: formatting.formatCount(usage.sms.sentToday), limit: formatting.formatCount(usage.sms.dailyLimit) })}</span>
                  <span>{formatting.formatPercent(getUsagePercentage(usage.sms.sentToday, usage.sms.dailyLimit), { maximumFractionDigits: 0 })}</span>
                </div>
                <div className="w-full bg-pp-surface-3 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full ${getUsageColor(getUsagePercentage(usage.sms.sentToday, usage.sms.dailyLimit))}`}
                    style={{ width: `${getUsagePercentage(usage.sms.sentToday, usage.sms.dailyLimit)}%` }}
                  />
                </div>
              </div>
            </div>
          </Card>

          {/* Email Usage */}
          <Card className="p-4 bg-pp-surface border-pp-border">
            <h3 className="font-medium text-pp-fg mb-4">{t('center.usage.emailTitle')}</h3>
            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-sm text-pp-fg-soft mb-1">
                  <span>{t('center.usage.monthly', { used: formatting.formatCount(usage.email.sentThisMonth), limit: formatting.formatCount(usage.email.monthlyLimit) })}</span>
                  <span>{formatting.formatPercent(getUsagePercentage(usage.email.sentThisMonth, usage.email.monthlyLimit), { maximumFractionDigits: 0 })}</span>
                </div>
                <div className="w-full bg-pp-surface-3 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full ${getUsageColor(getUsagePercentage(usage.email.sentThisMonth, usage.email.monthlyLimit))}`}
                    style={{ width: `${getUsagePercentage(usage.email.sentThisMonth, usage.email.monthlyLimit)}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-sm text-pp-fg-soft mb-1">
                  <span>{t('center.usage.daily', { used: formatting.formatCount(usage.email.sentToday), limit: formatting.formatCount(usage.email.dailyLimit) })}</span>
                  <span>{formatting.formatPercent(getUsagePercentage(usage.email.sentToday, usage.email.dailyLimit), { maximumFractionDigits: 0 })}</span>
                </div>
                <div className="w-full bg-pp-surface-3 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full ${getUsageColor(getUsagePercentage(usage.email.sentToday, usage.email.dailyLimit))}`}
                    style={{ width: `${getUsagePercentage(usage.email.sentToday, usage.email.dailyLimit)}%` }}
                  />
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Quick Send Actions */}
      <Card className="p-4 bg-pp-surface border-pp-border">
        <h3 className="font-medium text-pp-fg mb-3">{t('center.quickActions')}</h3>
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            onClick={() => handleQuickSend('sms')}
            disabled={!smsEnabled}
            className="h-auto min-h-[44px] xl:min-h-0 py-2 flex items-center gap-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
            </svg>
            {t('center.sendSms')}
          </Button>
          <Button
            type="button"
            onClick={() => handleQuickSend('email')}
            disabled={!emailEnabled}
            variant="outline"
            className="h-auto min-h-[44px] xl:min-h-0 py-2 flex items-center gap-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            {t('center.sendEmail')}
          </Button>
          <Link href={`${basePath}/settings/notifications/sms-center`}>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-[44px] xl:min-h-0 py-2 flex items-center gap-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              {t('center.smsCenter')}
            </Button>
          </Link>
        </div>
      </Card>

      {/* Quick Info */}
      <Card className="p-4 bg-pp-info-soft border-pp-info/30">
        <h3 className="font-medium text-pp-info">{t('center.gettingStarted')}</h3>
        <ul className="mt-2 text-sm text-pp-info space-y-1 list-disc list-inside">
          <li>{t('center.steps.provider')}</li>
          <li>{t('center.steps.email')}</li>
          <li>{t('center.steps.templates', { variable: '{{customer_name}}' })}</li>
          <li>{t('center.steps.autoTriggers')}</li>
        </ul>
      </Card>

      {/* Send Message Modal */}
      <SendMessageModal
        isOpen={showSendModal}
        onClose={() => setShowSendModal(false)}
        defaultChannel={defaultChannel}
        onSent={() => fetchData()}
      />
    </div>
  )
}

export default function NotificationsPage() {
  return (
    <CompanyScopeGuard>
      <NotificationsPageInner />
    </CompanyScopeGuard>
  )
}