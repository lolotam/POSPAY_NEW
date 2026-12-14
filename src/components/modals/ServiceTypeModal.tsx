'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect } from 'react'
import { moneyInputStep } from '@/lib/money'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface ServiceTypeModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (serviceType: { id: string; name: string; defaultHours: string | null; defaultRate: string | null }) => void
  initialName?: string
}

export function ServiceTypeModal({ isOpen, onClose, onCreated, initialName = '' }: ServiceTypeModalProps) {
  const t = useTranslations('autoService')
  const { currency } = useCurrency()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState({
    name: initialName,
    description: '',
    defaultHours: '',
    defaultRate: '',
  })

  useEffect(() => {
    if (isOpen) {
      setFormData(prev => ({ ...prev, name: initialName }))
      setError('')
    }
  }, [isOpen, initialName])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')

    try {
      const res = await fetch('/api/service-types', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          defaultHours: formData.defaultHours ? parseFloat(formData.defaultHours) : null,
          defaultRate: formData.defaultRate ? parseFloat(formData.defaultRate) : null,
        }),
      })

      if (res.ok) {
        const serviceType = await res.json()
        onCreated(serviceType)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('modals.quickServiceType.createFailed'))
      }
    } catch {
      setError(t('modals.quickServiceType.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({ name: '', description: '', defaultHours: '', defaultRate: '' })
    setError('')
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t('shared.serviceType.new')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="default"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
          >
            {t('shared.cancel')}
          </Button>
          <Button
            type="submit"
            form="quick-service-type-form"
            variant="default"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? t('shared.creating') : t('modals.quickServiceType.create')}
          </Button>
        </div>
      }
    >
      <form id="quick-service-type-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modals.quickServiceType.name')}</label>
          <Input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
            placeholder={t('modals.quickServiceType.nameExample')}
            required
            autoFocus
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.description')}</label>
          <textarea
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
            rows={2}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.serviceType.hours')}</label>
            <Input
              type="number"
              step="0.25"
              min="0"
              value={formData.defaultHours}
              onChange={(e) => setFormData({ ...formData, defaultHours: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
              placeholder={t('shared.serviceType.hoursExample')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modals.quickServiceType.rate')}</label>
            <Input
              type="number"
              step={moneyInputStep(currency)}
              min="0"
              value={formData.defaultRate}
              onChange={(e) => setFormData({ ...formData, defaultRate: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
              placeholder={t('modals.quickServiceType.rateExample')}
            />
          </div>
        </div>
      </form>
    </Modal>
  )
}
