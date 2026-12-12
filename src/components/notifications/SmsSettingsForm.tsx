'use client'

import { useState, useEffect, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Check } from 'lucide-react'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card } from '@/components/ui/card'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { touchCheckbox, touchCheckboxMark } from '@/components/ui/touch-target'

interface SmsSettingsFormProps {
  onSave?: () => void
}

interface StaticParam {
  key: string
  value: string
}

interface SmsSettings {
  isEnabled: boolean
  // SMS Gateway (ERPNext style)
  genericApiUrl?: string | null
  genericMethod?: string | null
  genericMessageParam?: string | null
  genericRecipientParam?: string | null
  genericStaticParams?: StaticParam[] | null
  // Limits
  dailyLimit?: number | null
  monthlyLimit?: number | null
}

export function SmsSettingsForm({ onSave }: SmsSettingsFormProps) {
  const t = useTranslations('notificationSettings')
  const { describe } = useErrorDisplay()
  const [settings, setSettings] = useState<SmsSettings>({
    isEnabled: false,
    genericMethod: 'POST',
    genericMessageParam: 'text',
    genericRecipientParam: 'to',
    genericStaticParams: [],
    dailyLimit: 500,
    monthlyLimit: 10000,
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: ReactNode } | null>(null)
  const [testPhone, setTestPhone] = useState('')
  const [sendingTest, setSendingTest] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveSuccess, setSaveSuccess] = useState(false)

  useEffect(() => {
    fetchSettings()
  }, [])

  const fetchSettings = async () => {
    try {
      const res = await fetch('/api/sms-settings')
      if (res.ok) {
        const data = await res.json()
        setSettings({
          isEnabled: data.isEnabled || false,
          genericApiUrl: data.genericApiUrl || '',
          genericMethod: data.genericMethod || 'POST',
          genericMessageParam: data.genericMessageParam || 'text',
          genericRecipientParam: data.genericRecipientParam || 'to',
          genericStaticParams: data.genericStaticParams || [],
          dailyLimit: data.dailyLimit || 500,
          monthlyLimit: data.monthlyLimit || 10000,
        })
      }
    } catch (error) {
      console.error('Failed to fetch SMS settings:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    setSaveError(null)
    setSaveSuccess(false)
    try {
      const res = await fetch('/api/sms-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...settings,
          provider: 'generic_http', // Always use generic HTTP
        }),
      })

      if (res.ok) {
        setSaveSuccess(true)
        onSave?.()
        setTimeout(() => setSaveSuccess(false), 3000)
      } else {
        const data = await res.json().catch(() => null)
        const descriptor = data ? resolveErrorDescriptor(data) : null
        setSaveError(descriptor ? describe(descriptor) : t('smsSettings.saveFailed'))
      }
    } catch (error) {
      console.error('Failed to save SMS settings:', error)
      setSaveError(t('smsSettings.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleSendTest = async () => {
    if (!testPhone) return

    setSendingTest(true)
    setTestResult(null)
    try {
      const res = await fetch('/api/sms-settings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ action: 'send_test', testPhone }),
      })

      const result = await res.json().catch(() => null)

      // A failed test answers 200 with a failed operation, so the result of
      // the operation decides, not the status of the answer.
      const descriptor = result?.issue
        ? resolveErrorDescriptor({ issue: result.issue })
        : resolveErrorDescriptor(result)

      setTestResult({
        success: Boolean(result?.success),
        message: result?.success
          ? result.messageId
            ? (
              <>
                {t('smsSettings.testSent')}{' '}
                (<bdi dir="ltr">{result.messageId}</bdi>)
              </>
            )
            : t('smsSettings.testSent')
          : descriptor
            ? describe(descriptor)
            : describe({ code: 'DELIVERY_FAILED' }),
      })
    } catch {
      setTestResult({ success: false, message: describe({ code: 'DELIVERY_FAILED' }) })
    } finally {
      setSendingTest(false)
    }
  }

  const addStaticParam = () => {
    const params = settings.genericStaticParams || []
    setSettings({
      ...settings,
      genericStaticParams: [...params, { key: '', value: '' }],
    })
  }

  const updateStaticParam = (index: number, field: 'key' | 'value', value: string) => {
    const params = [...(settings.genericStaticParams || [])]
    params[index] = { ...params[index], [field]: value }
    setSettings({ ...settings, genericStaticParams: params })
  }

  const removeStaticParam = (index: number) => {
    const params = settings.genericStaticParams?.filter((_, i) => i !== index)
    setSettings({ ...settings, genericStaticParams: params })
  }

  if (loading) {
    return <div className="p-4">{t('common.loading')}</div>
  }

  return (
    <div className="space-y-6">
      {/* Enable/Disable Toggle */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-medium">{t('smsSettings.section')}</h3>
          <p className="text-sm text-pp-fg-muted">{t('smsSettings.sectionBody')}</p>
        </div>
        {/* The switch keeps its look, and the whole switch is the area the
            finger lands on: the field itself covers the switch and the label
            forwards the click to it. */}
        <label className="relative inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.isEnabled}
            onChange={(e) => setSettings({ ...settings, isEnabled: e.target.checked })}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 peer"
          />
          <div className="relative w-11 h-6 bg-pp-surface-3 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-pp-ring rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-pp-surface after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-pp-surface after:border-pp-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-pp-primary"></div>
        </label>
      </div>

      {/* SMS Gateway Settings */}
      <Card className="p-4 space-y-4">
        <h4 className="font-medium">{t('smsSettings.gatewayTitle')}</h4>

        {/* SMS Gateway URL */}
        <div>
          <Label>{t('smsSettings.gatewayUrl')}</Label>
          <Input
            value={settings.genericApiUrl || ''}
            onChange={(e) => setSettings({ ...settings, genericApiUrl: e.target.value })}
            placeholder="https://cloud.websms.lk/smsAPI"
          />
        </div>

        {/* Parameter Names */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label>{t('smsSettings.messageParam')}</Label>
            <Input
              value={settings.genericMessageParam || 'text'}
              onChange={(e) => setSettings({ ...settings, genericMessageParam: e.target.value })}
              placeholder="text"
            />
          </div>
          <div>
            <Label>{t('smsSettings.receiverParam')}</Label>
            <Input
              value={settings.genericRecipientParam || 'to'}
              onChange={(e) => setSettings({ ...settings, genericRecipientParam: e.target.value })}
              placeholder="to"
            />
          </div>
        </div>

        {/* Static Parameters Table */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <Label>{t('smsSettings.staticParams')}</Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addStaticParam}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {t('smsSettings.addRow')}
            </Button>
          </div>
          <div className="border border-pp-border rounded-md overflow-x-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="bg-pp-surface-2">
                <tr>
                  <th className="px-3 py-2 text-start font-medium text-pp-fg-muted">{t('smsSettings.paramName')}</th>
                  <th className="px-3 py-2 text-start font-medium text-pp-fg-muted">{t('smsSettings.paramValue')}</th>
                  <th className="px-3 py-2 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {(settings.genericStaticParams?.length || 0) === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-3 py-4 text-center text-pp-fg-muted">
                      {t('smsSettings.noParams')}
                    </td>
                  </tr>
                ) : (
                  settings.genericStaticParams?.map((param, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2">
                        <Input
                          value={param.key}
                          onChange={(e) => updateStaticParam(i, 'key', e.target.value)}
                          placeholder="apikey"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          value={param.value}
                          onChange={(e) => updateStaticParam(i, 'value', e.target.value)}
                          placeholder="your_api_key"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeStaticParam(i)}
                          aria-label={t('smsSettings.removeParam')}
                          className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-danger hover:text-pp-danger text-lg"
                        >
                          &times;
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Use POST checkbox */}
        <div className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
          <Checkbox
            id="usePost"
            checked={settings.genericMethod === 'POST'}
            onCheckedChange={(checked) =>
              setSettings({ ...settings, genericMethod: checked === true ? 'POST' : 'GET' })
            }
            aria-label={t('smsSettings.usePost')}
            className={touchCheckbox}
          >
            <CheckboxIndicator className={touchCheckboxMark}>
              <Check size={12} aria-hidden="true" />
            </CheckboxIndicator>
          </Checkbox>
          <Label htmlFor="usePost" className="mb-0 cursor-pointer">{t('smsSettings.usePost')}</Label>
        </div>
      </Card>

      {/* Rate Limits */}
      <Card className="p-4 space-y-4">
        <h4 className="font-medium">{t('smsSettings.limitsTitle')}</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label>{t('smsSettings.dailyLimit')}</Label>
            <Input
              type="number"
              value={settings.dailyLimit || 500}
              onChange={(e) => setSettings({ ...settings, dailyLimit: parseInt(e.target.value) || 500 })}
              min={1}
            />
          </div>
          <div>
            <Label>{t('smsSettings.monthlyLimit')}</Label>
            <Input
              type="number"
              value={settings.monthlyLimit || 10000}
              onChange={(e) => setSettings({ ...settings, monthlyLimit: parseInt(e.target.value) || 10000 })}
              min={1}
            />
          </div>
        </div>
      </Card>

      {/* Test SMS */}
      <Card className="p-4 space-y-4">
        <h4 className="font-medium">{t('smsSettings.testTitle')}</h4>
        <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 sm:items-end">
          <div className="flex-1">
            <Label>{t('smsSettings.testPhone')}</Label>
            <Input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="+965 5000 0000"
            />
          </div>
          <Button
            type="button"
            onClick={handleSendTest}
            disabled={sendingTest || !testPhone || !settings.genericApiUrl}
            className="h-auto min-h-[44px] xl:min-h-0"
          >
            {sendingTest ? t('smsSettings.sending') : t('smsSettings.sendTest')}
          </Button>
        </div>

        {testResult && (
          <div className={`p-3 rounded-md ${testResult.success ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-danger-soft text-pp-danger'}`}>
            {testResult.message}
          </div>
        )}
      </Card>

      {/* Save Status */}
      {saveError && (
        <div className="p-3 rounded-md bg-pp-danger-soft text-pp-danger">
          {saveError}
        </div>
      )}
      {saveSuccess && (
        <div className="p-3 rounded-md bg-pp-success-soft text-pp-success">
          {t('smsSettings.saved')}
        </div>
      )}

      {/* Save Button */}
      <div className="flex justify-end">
        <Button type="button" onClick={handleSave} disabled={saving} className="h-auto min-h-[44px] xl:min-h-0">
          {saving ? t('smsSettings.saving') : t('smsSettings.save')}
        </Button>
      </div>
    </div>
  )
}
