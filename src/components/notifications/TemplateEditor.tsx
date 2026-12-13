'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown } from 'lucide-react'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { Textarea } from '@ui-sdk/react/textarea'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Modal } from '@/components/ui/modal'
import { VariablePicker } from './VariablePicker'
import { translateDynamic } from './translation-keys'
import { touchCheckbox, touchCheckboxMark } from '@/components/ui/touch-target'
import { useFormatting } from '@/hooks/useFormatting'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { previewTemplate, sampleTemplateVariables } from '@/lib/notifications/templates/preview'
import type { NotificationChannel, TriggerEvent } from '@/lib/notifications/types'

interface Template {
  id?: string
  name: string
  channel: NotificationChannel
  triggerEvent?: string | null
  isAutoTrigger: boolean
  smsContent?: string | null
  emailSubject?: string | null
  emailBody?: string | null
  isActive: boolean
}

interface TemplateEditorProps {
  isOpen: boolean
  onClose: () => void
  template?: Template | null
  onSave: (template: Template) => Promise<void>
}

/**
 * The events a template can be sent on, and the key of the sentence of each
 * of them. The value of the event is a machine value and never changes; the
 * key of the sentence is the one of the dictionary.
 */
const TRIGGER_EVENTS: { value: TriggerEvent; key: string }[] = [
  { value: 'work_order.created', key: 'editor.events.workOrderCreated' },
  { value: 'work_order.completed', key: 'editor.events.workOrderCompleted' },
  { value: 'work_order.invoice_created', key: 'editor.events.workOrderInvoiceCreated' },
  { value: 'appointment.created', key: 'editor.events.appointmentCreated' },
  { value: 'appointment.confirmed', key: 'editor.events.appointmentConfirmed' },
  { value: 'appointment.reminder', key: 'editor.events.appointmentReminder' },
  { value: 'appointment.reminder_1h', key: 'editor.events.appointmentReminder1h' },
  { value: 'sale.completed', key: 'editor.events.saleCompleted' },
  { value: 'vehicle.service_due', key: 'editor.events.vehicleServiceDue' },
  { value: 'customer.birthday', key: 'editor.events.customerBirthday' },
  { value: 'estimate.approved', key: 'editor.events.estimateApproved' },
  { value: 'estimate.rejected', key: 'editor.events.estimateRejected' },
]

function TemplateSelect({ label, items, value, onChange }: {
  label: string
  items: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select items={items} value={value} onValueChange={next => { if (typeof next === 'string') onChange(next) }}>
      <SelectLabel className="text-sm font-medium">{label}</SelectLabel>
      <SelectTrigger className={`mt-1 xl:min-h-0 ${hierarchyStyles.selectTrigger}`}>
        <SelectValue />
        <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
      </SelectTrigger>
      <SelectContent className={hierarchyStyles.selectContent}>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value} className={`xl:min-h-0 ${hierarchyStyles.selectItem}`}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function TemplateEditor({ isOpen, onClose, template, onSave }: TemplateEditorProps) {
  const t = useTranslations('notificationSettings')
  const { context: formatting } = useFormatting({ channel: 'sms' })
  const [formData, setFormData] = useState<Template>({
    name: '',
    channel: 'sms',
    isAutoTrigger: false,
    isActive: true,
  })
  const [saving, setSaving] = useState(false)
  const [showVariables, setShowVariables] = useState(false)
  const [activeField, setActiveField] = useState<'sms' | 'subject' | 'body'>('sms')
  const [previewMode, setPreviewMode] = useState(false)

  useEffect(() => {
    if (template) {
      setFormData(template)
    } else {
      setFormData({
        name: '',
        channel: 'sms',
        isAutoTrigger: false,
        isActive: true,
      })
    }
  }, [template, isOpen])

  const handleSave = async () => {
    if (!isOpen) return
    if (!formData.name) return

    setSaving(true)
    try {
      await onSave(formData)
      onClose()
    } catch (error) {
      console.error('Failed to save template:', error)
    } finally {
      setSaving(false)
    }
  }

  const insertVariable = (variable: string) => {
    const tag = `{{${variable}}}`

    if (activeField === 'sms') {
      setFormData({
        ...formData,
        smsContent: (formData.smsContent || '') + tag,
      })
    } else if (activeField === 'subject') {
      setFormData({
        ...formData,
        emailSubject: (formData.emailSubject || '') + tag,
      })
    } else if (activeField === 'body') {
      setFormData({
        ...formData,
        emailBody: (formData.emailBody || '') + tag,
      })
    }

    setShowVariables(false)
  }

  /**
   * The sample of a field of the template.
   *
   * The substitution is the one of the sender: the body of an email is an
   * HTML document, so its values are escaped the way the sender escapes
   * them, and the text of an SMS and the subject of an email are written as
   * they are.
   */
  const previewVariables = previewMode
    ? sampleTemplateVariables(formatting.currency ?? undefined, formatting.referenceTime, {
        locale: formatting.locale,
        dateFormat: formatting.dateFormat,
        timeFormat: formatting.timeFormat,
        timeZone: formatting.timeZone,
      })
    : undefined
  const getPreviewContent = (content: string, escapeHtml = false) =>
    previewTemplate(content, undefined, previewVariables, { escapeHtml })

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={template?.id ? t('editor.editTitle') : t('editor.createTitle')}
    >
      <div className="space-y-4 p-4">
        {/* Name */}
        <div>
          <Label>{t('editor.name')}</Label>
          <Input
            aria-label={t('editor.name')}
            className="min-h-[44px] xl:min-h-0"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            placeholder={t('editor.namePlaceholder')}
          />
        </div>

        {/* Channel */}
        <TemplateSelect
          label={t('editor.channel')}
          value={formData.channel}
          items={(['sms', 'email', 'both'] as const).map(value => ({ value, label: t(`editor.channelLabels.${value}`) }))}
          onChange={value => setFormData({ ...formData, channel: value as NotificationChannel })}
        />

        {/* Auto-Trigger Settings */}
        <div className="space-y-2">
          <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
            <Checkbox
              checked={formData.isAutoTrigger}
              onCheckedChange={(checked) =>
                setFormData({ ...formData, isAutoTrigger: checked === true })
              }
              aria-label={t('editor.autoTrigger')}
              className={touchCheckbox}
            >
              <CheckboxIndicator className={touchCheckboxMark}>
                <Check size={12} aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            <span className="text-sm">{t('editor.autoTrigger')}</span>
          </label>

          {formData.isAutoTrigger && (
            <TemplateSelect
              label={t('editor.triggerEvent')}
              value={formData.triggerEvent || 'none'}
              items={[
                { value: 'none', label: t('editor.selectEvent') },
                ...TRIGGER_EVENTS.map(event => ({ value: event.value, label: translateDynamic(t, event.key, event.value) })),
              ]}
              onChange={value => setFormData({ ...formData, triggerEvent: value === 'none' ? null : value })}
            />
          )}
        </div>

        {/* Preview Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">{t('editor.content')}</span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowVariables(true)}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {t('editor.insertVariable')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPreviewMode(!previewMode)}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {previewMode ? t('editor.editMode') : t('editor.samplePreview')}
            </Button>
          </div>
        </div>

        {previewMode && (
          <p className="text-xs text-pp-fg-muted">{t('editor.previewNotice')}</p>
        )}

        {/* SMS Content */}
        {(formData.channel === 'sms' || formData.channel === 'both') && (
          <div>
            <Label>{t('editor.smsContent')}</Label>
            {previewMode ? (
              <div className="mt-1 p-3 bg-pp-surface-2 rounded-md text-sm whitespace-pre-wrap">
                {getPreviewContent(formData.smsContent || '')}
              </div>
            ) : (
              <Textarea
                className="mt-1 block w-full min-h-[44px] xl:min-h-0 rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted shadow-pp-sm focus:border-pp-primary focus:ring-pp-ring text-[16px] md:text-sm px-3 py-2"
                aria-label={t('editor.smsContent')}
                rows={4}
                value={formData.smsContent || ''}
                onChange={(e) => setFormData({ ...formData, smsContent: e.target.value })}
                onFocus={() => setActiveField('sms')}
                placeholder={t('editor.smsPlaceholder', {
                  firstName: '{{customer_first_name}}',
                  when: '{{appointment_datetime}}',
                })}
              />
            )}
            <p className="text-xs text-pp-fg-muted mt-1">
              {t('editor.characters', { count: formData.smsContent?.length || 0 })}
              {formData.smsContent && formData.smsContent.length > 160 && (
                <span className="text-pp-warning">
                  {' '}
                  {t('editor.segments', { count: Math.ceil(formData.smsContent.length / 153) })}
                </span>
              )}
            </p>
          </div>
        )}

        {/* Email Content */}
        {(formData.channel === 'email' || formData.channel === 'both') && (
          <>
            <div>
              <Label>{t('editor.emailSubject')}</Label>
              {previewMode ? (
                <div className="mt-1 p-3 bg-pp-surface-2 rounded-md text-sm">
                  {getPreviewContent(formData.emailSubject || '')}
                </div>
              ) : (
                <Input
                  aria-label={t('editor.emailSubject')}
                  className="min-h-[44px] xl:min-h-0"
                  value={formData.emailSubject || ''}
                  onChange={(e) => setFormData({ ...formData, emailSubject: e.target.value })}
                  onFocus={() => setActiveField('subject')}
                  placeholder={t('editor.subjectPlaceholder', { business: '{{business_name}}' })}
                />
              )}
            </div>

            <div>
              <Label>{t('editor.emailBody')}</Label>
              {previewMode ? (
                <div
                  className="mt-1 p-3 bg-pp-surface-2 rounded-md text-sm prose prose-sm max-w-none"
                  dangerouslySetInnerHTML={{
                    // The composition is made first and the result is
                    // cleaned after it by the same list that cleans the body
                    // that is sent, so the preview is the message that will
                    // be sent and never a live tag of a value.
                    __html: getPreviewContent(formData.emailBody || '', true),
                  }}
                />
              ) : (
                <Textarea
                  className="mt-1 block w-full min-h-[44px] xl:min-h-0 rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted shadow-pp-sm focus:border-pp-primary focus:ring-pp-ring text-[16px] md:text-sm px-3 py-2 font-mono"
                  aria-label={t('editor.emailBody')}
                  rows={8}
                  value={formData.emailBody || ''}
                  onChange={(e) => setFormData({ ...formData, emailBody: e.target.value })}
                  onFocus={() => setActiveField('body')}
                  placeholder={t('editor.bodyPlaceholder', {
                    customer: '{{customer_name}}',
                    when: '{{appointment_datetime}}',
                  })}
                />
              )}
            </div>
          </>
        )}

        {/* Active Toggle */}
        <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
          <Checkbox
            checked={formData.isActive}
            onCheckedChange={(checked) =>
              setFormData({ ...formData, isActive: checked === true })
            }
            aria-label={t('editor.isActive')}
            className={touchCheckbox}
          >
            <CheckboxIndicator className={touchCheckboxMark}>
              <Check size={12} aria-hidden="true" />
            </CheckboxIndicator>
          </Checkbox>
          <span className="text-sm">{t('editor.isActive')}</span>
        </label>

        {/* Actions */}
        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-pp-border">
          <Button type="button" variant="outline" onClick={onClose} className="h-auto min-h-[44px] xl:min-h-0">
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => { if (isOpen) handleSave() }}
            disabled={!isOpen || saving || !formData.name}
            className="h-auto min-h-[44px] xl:min-h-0"
          >
            {saving ? t('editor.saving') : template?.id ? t('editor.update') : t('editor.create')}
          </Button>
        </div>
      </div>

      {/* Variable Picker Modal */}
      <VariablePicker
        isOpen={showVariables}
        onClose={() => setShowVariables(false)}
        onSelect={insertVariable}
      />
    </Modal>
  )
}
