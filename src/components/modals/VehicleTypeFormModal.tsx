'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormSelect, FormTextarea, FormField } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { Loader2 } from 'lucide-react'
import { useIsMobile } from '@/hooks/useResponsive'

interface VehicleType {
  id: string
  name: string
  description: string | null
  bodyType: string
  wheelCount: number
  isActive: boolean
  isDefault?: boolean
  isSystemDefault?: boolean
}

interface VehicleTypeFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: () => void
  editType?: VehicleType | null
}

const initialFormData = {
  name: '',
  description: '',
  bodyType: 'sedan',
  wheelCount: 4,
}

const bodyTypeLabelKeys = {
  motorcycle: 'shared.bodyType.motorcycle',
  scooter: 'shared.bodyType.scooter',
  three_wheeler: 'shared.bodyType.three_wheeler',
  sedan: 'shared.bodyType.sedan',
  hatchback: 'shared.bodyType.hatchback',
  suv: 'shared.bodyType.suv',
  pickup: 'shared.bodyType.pickup',
  van: 'shared.bodyType.van',
  coupe: 'shared.bodyType.coupe',
  wagon: 'shared.bodyType.wagon',
  convertible: 'shared.bodyType.convertible',
  mini_truck: 'shared.bodyType.mini_truck',
  lorry: 'shared.bodyType.lorry',
  bus: 'shared.bodyType.bus',
  other: 'shared.bodyType.other',
} as const

export function VehicleTypeFormModal({ isOpen, onClose, onSaved, editType }: VehicleTypeFormModalProps) {
  const t = useTranslations('autoService')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState(initialFormData)

  useEffect(() => {
    if (isOpen) {
      if (editType) {
        setFormData({
          name: editType.name,
          description: editType.description || '',
          bodyType: editType.bodyType,
          wheelCount: editType.wheelCount,
        })
      } else {
        setFormData(initialFormData)
      }
      setError('')
    }
  }, [isOpen, editType])

  function handleClose() {
    setFormData(initialFormData)
    setError('')
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.name.trim()) {
      setError(t('modals.vehicleType.nameRequired'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editType ? `/api/vehicle-types/${editType.id}` : '/api/vehicle-types'
      const method = editType ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          description: formData.description || null,
          bodyType: formData.bodyType,
          wheelCount: formData.wheelCount,
        }),
      })

      if (res.ok) {
        toast.success(editType ? t('modals.vehicleType.updated') : t('modals.vehicleType.created'))
        onSaved()
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('modals.vehicleType.saveFailed'))
      }
    } catch {
      setError(t('modals.vehicleType.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const isMobile = useIsMobile()

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editType ? t('modals.vehicleType.edit') : t('modals.vehicleType.create')}
      size={isMobile ? 'full' : 'md'}
      footer={
        <div className="flex flex-col sm:flex-row justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
          >
            {t('shared.cancel')}
          </Button>
          <Button
            type="submit"
            form="vehicle-type-form"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {saving && <Loader2 size={16} className="animate-spin" />}
            {editType ? t('shared.update') : t('shared.create')}
          </Button>
        </div>
      }
    >
      <form id="vehicle-type-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <FormField label={t('shared.requiredName')} required>
          <FormInput
            type="text"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            placeholder={t('modals.vehicleType.nameExample')}
            required
          />
        </FormField>

        <FormField label={t('modals.vehicleType.bodyType')}>
          <FormSelect
            value={formData.bodyType}
            onChange={(e) => setFormData({ ...formData, bodyType: e.target.value })}
            disabled={!!editType}
          >
            {Object.entries(bodyTypeLabelKeys).map(([value, labelKey]) => (
              <option key={value} value={value}>{t(labelKey)}</option>
            ))}
          </FormSelect>
          {editType && (
            <p className="text-xs text-pp-fg-muted mt-1">{t('modals.vehicleType.bodyTypeLocked')}</p>
          )}
        </FormField>

        <FormField label={t('modals.vehicleType.wheelCount')}>
          <div className="flex items-center gap-2">
            <FormInput
              type="number"
              value={formData.wheelCount}
              onChange={(e) => setFormData({ ...formData, wheelCount: parseInt(e.target.value) || 4 })}
              min={1}
              max={20}
              className="w-24"
            />
            <span className="text-sm text-pp-fg-muted">{t('modals.vehicleType.wheels', { count: formData.wheelCount })}</span>
          </div>
        </FormField>

        <FormField label={t('shared.description')}>
          <FormTextarea
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            rows={2}
            placeholder={t('shared.optionalDescription')}
          />
        </FormField>
      </form>
    </Modal>
  )
}
