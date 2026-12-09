'use client'

import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslations } from 'next-intl'

interface VehicleMake {
  id: string
  name: string
}

interface VehicleModelModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (model: { id: string; name: string; makeId: string }) => void
  initialName?: string
  makes: VehicleMake[]
  selectedMakeId?: string
}

export function VehicleModelModal({
  isOpen,
  onClose,
  onCreated,
  initialName = '',
  makes,
  selectedMakeId = ''
}: VehicleModelModalProps) {
  const t = useTranslations('pos')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState({
    name: initialName,
    makeId: selectedMakeId,
  })

  useEffect(() => {
    if (isOpen) {
      setFormData({ name: initialName, makeId: selectedMakeId })
      setError('')
    }
  }, [isOpen, initialName, selectedMakeId])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')

    if (!formData.makeId) {
      setError(t('vehicleModel.errors.selectMake'))
      setSaving(false)
      return
    }

    try {
      const res = await fetch('/api/vehicle-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.ok) {
        const model = await res.json()
        onCreated(model)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('vehicleModel.errors.createFailed'))
      }
    } catch {
      setError(t('vehicleModel.errors.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({ name: '', makeId: '' })
    setError('')
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t('vehicleModel.title')}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="vehicle-model-form"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? t('common.creating') : t('vehicleModel.create')}
          </Button>
        </div>
      }
    >
      <form id="vehicle-model-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicleModel.make')}</label>
          <select
            value={formData.makeId}
            onChange={(e) => setFormData({ ...formData, makeId: e.target.value })}
            className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
            required
          >
            <option value="">{t('vehicleModel.selectMake')}</option>
            {makes.map(make => (
              <option key={make.id} value={make.id}>{make.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicleModel.modelName')}</label>
          <Input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
            placeholder={t('vehicleModel.modelPlaceholder', { example: 'CBR 150R, FZ-S, Pulsar' })}
            required
            autoFocus
          />
        </div>
      </form>
    </Modal>
  )
}
