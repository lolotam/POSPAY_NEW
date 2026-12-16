'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Bell, Mail, MessageSquare, CheckCircle, ChevronDown, ChevronUp } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface StepNotificationsProps {
  data: SetupWizardData
  businessType: string
  onChange: (updates: Partial<SetupWizardData>) => void
  onNext: () => void
  onBack: () => void
}

// Available trigger events per business type
const TRIGGER_OPTIONS = [
  { key: 'sale.completed', label: 'stepNotifications.saleCompleted.title', description: 'stepNotifications.saleCompleted.description' },
  { key: 'work_order.created', label: 'stepNotifications.workOrderCreated.title', description: 'stepNotifications.workOrderCreated.description', businessTypes: ['auto_service'] },
  { key: 'work_order.completed', label: 'stepNotifications.workOrderCompleted.title', description: 'stepNotifications.workOrderCompleted.description', businessTypes: ['auto_service'] },
  { key: 'appointment.reminder', label: 'stepNotifications.appointmentReminder.title', description: 'stepNotifications.appointmentReminder.description', businessTypes: ['auto_service', 'restaurant', 'dealership'] },
  { key: 'reservation.confirmed', label: 'stepNotifications.reservationConfirmed.title', description: 'stepNotifications.reservationConfirmed.description', businessTypes: ['restaurant'] },
] as const

export function StepNotifications({ data, businessType, onChange, onNext, onBack }: StepNotificationsProps) {
  const t = useTranslations('onboarding')
  const enabled = data.enableNotifications || false
  const smsProvider = data.smsProvider || 'none'
  const smsConfig = data.smsConfig || {}
  const enabledTriggers = data.enabledNotificationTriggers || []
  const [showSmsConfig, setShowSmsConfig] = useState(false)

  const updateSmsConfig = (key: string, value: string) => {
    onChange({ smsConfig: { ...smsConfig, [key]: value } })
  }

  const toggleTrigger = (key: string) => {
    const updated = enabledTriggers.includes(key)
      ? enabledTriggers.filter(t => t !== key)
      : [...enabledTriggers, key]
    onChange({ enabledNotificationTriggers: updated })
  }

  // Filter triggers relevant to this business type
  const availableTriggers = TRIGGER_OPTIONS.filter(
    trigger => !('businessTypes' in trigger) || trigger.businessTypes.some(type => type === businessType)
  )

  return (
    <div>
      {/* ==================== Enable Toggle ==================== */}
      <div className="mb-8">
        <div className="mb-6">
          <h2 className="text-xl font-bold text-pp-fg flex items-center gap-2">
            <Bell size={24} className="text-pp-primary" />
            {t('stepNotifications.title')}
          </h2>
          <p className="text-pp-fg-muted mt-1">
            {t('stepNotifications.description')}
          </p>
        </div>

        <label className="min-h-[44px] xl:min-h-0 flex items-center gap-3 p-4 border border-pp-border rounded cursor-pointer hover:bg-pp-surface-2 transition-colors">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onChange({ enableNotifications: e.target.checked })}
            className="w-5 h-5 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
          />
          <div>
            <p className="font-medium text-pp-fg">{t('stepNotifications.enable')}</p>
            <p className="text-sm text-pp-fg-muted">
              {t('stepNotifications.enableHint')}
            </p>
          </div>
        </label>
      </div>

      {enabled && (
        <>
          {/* ==================== Email (Platform Managed) ==================== */}
          <div className="mb-8">
            <div className="mb-4">
              <h3 className="text-lg font-semibold text-pp-fg flex items-center gap-2">
                <Mail size={20} className="text-pp-primary" />
                {t('stepNotifications.email')}
              </h3>
            </div>
            <div className="flex items-start gap-3 p-4 bg-pp-success-soft border border-pp-success rounded">
              <CheckCircle size={20} className="text-pp-success flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-pp-success">{t('stepNotifications.emailReady')}</p>
                <p className="text-xs text-pp-success mt-1">
                  {t('stepNotifications.emailHint')}
                </p>
              </div>
            </div>
          </div>

          {/* ==================== SMS Provider ==================== */}
          <div className="mb-8 pt-6 border-t border-pp-border">
            <div className="mb-4">
              <h3 className="text-lg font-semibold text-pp-fg flex items-center gap-2">
                <MessageSquare size={20} className="text-pp-primary" />
                {t('stepNotifications.smsProvider')}
              </h3>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
              {[
                { value: 'none', label: t('stepNotifications.noProvider') },
                { value: 'websms_lk', label: 'WebSMS.lk' },
                { value: 'twilio', label: 'Twilio' },
                { value: 'generic_http', label: t('stepNotifications.customProvider', { protocol: 'HTTP' }) },
              ].map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ smsProvider: opt.value })}
                  className={`min-h-[44px] xl:min-h-0 py-2.5 px-3 rounded border text-sm font-medium transition-colors ${
                    smsProvider === opt.value
                      ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                      : 'border-pp-border text-pp-fg-soft hover:border-pp-border-strong'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {smsProvider !== 'none' && (
              <div className="border border-pp-border rounded p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowSmsConfig(!showSmsConfig)}
                  className="min-h-[44px] xl:min-h-0 text-sm text-pp-primary hover:underline flex items-center gap-1"
                >
                  {t('stepNotifications.providerConfig')} {showSmsConfig ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {showSmsConfig && smsProvider === 'websms_lk' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('stepNotifications.apiKey')}</label>
                      <Input type="password" value={smsConfig.websmsApiKey || ''} onChange={(e) => updateSmsConfig('websmsApiKey', e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('stepNotifications.apiToken')}</label>
                      <Input type="password" value={smsConfig.websmsApiToken || ''} onChange={(e) => updateSmsConfig('websmsApiToken', e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('stepNotifications.senderId')}</label>
                      <Input type="text" value={smsConfig.websmsSenderId || ''} onChange={(e) => updateSmsConfig('websmsSenderId', e.target.value)} />
                    </div>
                  </div>
                )}

                {showSmsConfig && smsProvider === 'twilio' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('stepNotifications.accountSid')}</label>
                      <Input type="password" value={smsConfig.twilioAccountSid || ''} onChange={(e) => updateSmsConfig('twilioAccountSid', e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('stepNotifications.authToken')}</label>
                      <Input type="password" value={smsConfig.twilioAuthToken || ''} onChange={(e) => updateSmsConfig('twilioAuthToken', e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('stepNotifications.phone')}</label>
                      <Input type="text" value={smsConfig.twilioPhoneNumber || ''} onChange={(e) => updateSmsConfig('twilioPhoneNumber', e.target.value)} placeholder="+1234567890" />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ==================== Auto-trigger Templates ==================== */}
          <div className="mb-8 pt-6 border-t border-pp-border">
            <div className="mb-4">
              <h3 className="text-lg font-semibold text-pp-fg">{t('stepNotifications.autoSend')}</h3>
              <p className="text-sm text-pp-fg-muted mt-1">
                {t('stepNotifications.autoSendHint')}
              </p>
            </div>

            <div className="space-y-2">
              {availableTriggers.map(trigger => (
                <label
                  key={trigger.key}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-3 p-3 border border-pp-border rounded cursor-pointer hover:bg-pp-surface-2 transition-colors"
                >
                  <input
                    type="checkbox"
                    checked={enabledTriggers.includes(trigger.key)}
                    onChange={() => toggleTrigger(trigger.key)}
                    className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                  />
                  <div>
                    <p className="text-sm font-medium text-pp-fg">{t(trigger.label)}</p>
                    <p className="text-xs text-pp-fg-muted">{t(trigger.description)}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </>
      )}

      {/* ==================== Navigation Buttons ==================== */}
      <div className="mt-8 flex flex-wrap justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onBack}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
        >
          {t('wizard.back')}
        </Button>
        <Button
          type="button"
          onClick={onNext}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
        >
          {t('wizard.continue')}
        </Button>
      </div>
    </div>
  )
}
