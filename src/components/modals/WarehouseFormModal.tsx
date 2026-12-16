'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormTextarea, FormField } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { Loader2 } from 'lucide-react'
import { useIsMobile } from '@/hooks/useResponsive'

interface WarehouseData {
  id: string
  name: string
  code: string
  address: string | null
  phone: string | null
  email: string | null
  isDefault: boolean
  isActive: boolean
  createdAt: string
  updatedAt: string
}

interface WarehouseFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: () => void
  editWarehouse?: WarehouseData | null
}

const initialFormData = {
  name: '',
  code: '',
  address: '',
  phone: '',
  email: '',
  isDefault: false,
}

export function WarehouseFormModal({ isOpen, onClose, onSaved, editWarehouse }: WarehouseFormModalProps) {
  const t = useTranslations('inventory')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState(initialFormData)

  useEffect(() => {
    if (isOpen) {
      if (editWarehouse) {
        setFormData({
          name: editWarehouse.name,
          code: editWarehouse.code,
          address: editWarehouse.address || '',
          phone: editWarehouse.phone || '',
          email: editWarehouse.email || '',
          isDefault: editWarehouse.isDefault,
        })
      } else {
        setFormData(initialFormData)
      }
      setError('')
    }
  }, [isOpen, editWarehouse])

  function handleClose() {
    setFormData(initialFormData)
    setError('')
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.name.trim()) {
      setError(t('warehouseFormModal.nameRequired'))
      return
    }
    if (!formData.code.trim()) {
      setError(t('warehouseFormModal.codeRequired'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editWarehouse ? `/api/warehouses/${editWarehouse.id}` : '/api/warehouses'
      const method = editWarehouse ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          code: formData.code,
          address: formData.address || null,
          phone: formData.phone || null,
          email: formData.email || null,
          isDefault: formData.isDefault,
        }),
      })

      if (res.ok) {
        toast.success(editWarehouse ? t('warehouseFormModal.updated') : t('warehouseFormModal.created'))
        onSaved()
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('warehouseFormModal.saveFailed'))
      }
    } catch {
      setError(t('warehouseFormModal.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const isMobile = useIsMobile()

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editWarehouse ? t('warehouseFormModal.editTitle') : t('warehouseFormModal.createTitle')}
      size={isMobile ? 'full' : 'lg'}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField label={t('warehouseFormModal.name')} required>
            <FormInput
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder={t('warehouseFormModal.nameExample')}
              required
            />
          </FormField>
          <FormField label={t('warehouseFormModal.code')} required hint={t('warehouseFormModal.codeHint')}>
            <FormInput
              type="text"
              value={formData.code}
              onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
              placeholder={t('warehouseFormModal.codeExample', { code: 'MAIN' })}
              maxLength={20}
              required
              className="font-mono"
            />
          </FormField>
        </div>

        <FormField label={t('warehouseFormModal.address')}>
          <FormTextarea
            value={formData.address}
            onChange={(e) => setFormData({ ...formData, address: e.target.value })}
            rows={2}
            placeholder={t('warehouseFormModal.addressPlaceholder')}
          />
        </FormField>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField label={t('warehouseFormModal.phone')}>
            <FormInput
              type="text"
              value={formData.phone}
              onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
              placeholder={t('warehouseFormModal.optional')}
            />
          </FormField>
          <FormField label={t('warehouseFormModal.email')}>
            <FormInput
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              placeholder={t('warehouseFormModal.optional')}
            />
          </FormField>
        </div>

        <FormField>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={formData.isDefault}
              onChange={(e) => setFormData({ ...formData, isDefault: e.target.checked })}
              className="rounded border-pp-border text-pp-primary focus:ring-pp-ring touch-target h-5 w-5"
            />
            <span className="text-sm">{t('warehouseFormModal.defaultWarehouse')}</span>
          </div>
        </FormField>

        <div className="flex flex-col sm:flex-row justify-end gap-2 pt-4 border-t">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {t('stockAdjustmentModal.cancel')}
          </Button>
          <Button
            type="submit"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
          >
            {saving && <Loader2 size={16} className="animate-spin" />}
            {editWarehouse ? t('stockTransferFormModal.update') : t('warehouseFormModal.create')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
