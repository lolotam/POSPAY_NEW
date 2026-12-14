'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessType = (typeof BUSINESS_TYPES)[number]

/** The terminology map falls back to retail, so the terms do the same. */
function resolveBusinessType(value: string | null | undefined): BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value ?? '')
    ? (value as BusinessType)
    : 'retail'
}


interface CategoryModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (category: { id: string; name: string }) => void
  initialName?: string
}

export function CategoryModal({ isOpen, onClose, onCreated, initialName = '' }: CategoryModalProps) {
  const t = useTranslations('sales')
  const company = useCompanyOptional()
  const businessType = resolveBusinessType(company?.businessType)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState({
    name: initialName,
  })

  useEffect(() => {
    if (isOpen) {
      setFormData({ name: initialName })
      setError('')
    }
  }, [isOpen, initialName])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')

    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.ok) {
        const category = await res.json()
        onCreated(category)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('categoryModal.failedToCreate'))
      }
    } catch {
      setError(t('categoryModal.failedToCreate'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({ name: '' })
    setError('')
    onClose()
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t('categoryModal.title')} size="sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium mb-1">{t('categoryModal.name')}</label>
          <Input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
            placeholder={t(`categoryModal.namePlaceholders.${businessType}`)}
            required
            autoFocus
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {t('categoryModal.cancel')}
          </Button>
          <Button
            type="submit"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {saving ? t('categoryModal.creating') : t('categoryModal.createCategory')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
