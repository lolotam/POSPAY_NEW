'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Supplier {
  id: string
  name: string
  email: string | null
  phone: string | null
  address: string | null
  taxId: string | null
  taxInclusive: boolean
  isActive: boolean
}

interface SupplierModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (supplier: Supplier) => void
  initialName?: string
}

export function SupplierModal({ isOpen, onClose, onCreated, initialName = '' }: SupplierModalProps) {
  const t = useTranslations('purchasing')
  const tCommon = useTranslations('common')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState({
    name: initialName,
    email: '',
    phone: '',
    address: '',
    taxId: '',
    taxInclusive: false,
  })

  useEffect(() => {
    if (isOpen) {
      setFormData({
        name: initialName,
        email: '',
        phone: '',
        address: '',
        taxId: '',
        taxInclusive: false,
      })
      setError('')
    }
  }, [isOpen, initialName])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!isOpen) return
    setSaving(true)
    setError('')

    try {
      const res = await fetch('/api/suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email || null,
          phone: formData.phone || null,
          address: formData.address || null,
          taxId: formData.taxId || null,
          taxInclusive: formData.taxInclusive,
        }),
      })

      if (res.ok) {
        const supplier = await res.json()
        onCreated(supplier)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('suppliers.createFailed'))
      }
    } catch {
      setError(t('suppliers.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({
      name: '',
      email: '',
      phone: '',
      address: '',
      taxId: '',
      taxInclusive: false,
    })
    setError('')
    onClose()
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t('suppliers.newTitle')} size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-sm font-medium mb-1">{t('suppliers.nameLabel')} *</label>
            <Input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
              placeholder={t('suppliers.namePlaceholder')}
              required
              autoFocus
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">{t('suppliers.emailLabel')}</label>
            <Input
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
              placeholder={t('suppliers.emailPlaceholder')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">{t('suppliers.phoneLabel')}</label>
            <Input
              type="text"
              value={formData.phone}
              onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
              className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
              placeholder={t('suppliers.phonePlaceholder')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">{t('suppliers.taxIdLabel')}</label>
            <Input
              type="text"
              value={formData.taxId}
              onChange={(e) => setFormData({ ...formData, taxId: e.target.value })}
              className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
              placeholder={t('suppliers.taxIdPlaceholder')}
            />
          </div>

          <div className="flex items-center">
            <label className="flex items-center gap-2 cursor-pointer min-h-[44px] xl:min-h-0">
              <input
                type="checkbox"
                checked={formData.taxInclusive}
                onChange={(e) => setFormData({ ...formData, taxInclusive: e.target.checked })}
                className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
              />
              <span className="text-sm">{t('suppliers.taxInclusivePricing')}</span>
            </label>
          </div>

          <div className="md:col-span-2">
            <label className="block text-sm font-medium mb-1">{t('suppliers.addressLabel')}</label>
            <textarea
              value={formData.address}
              onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              rows={2}
              className="w-full px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring"
              placeholder={t('suppliers.addressPlaceholderShort')}
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-pp-border">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
          >
            {tCommon('cancel')}
          </Button>
          <Button
            type="submit"
            disabled={saving || !isOpen}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {saving ? t('suppliers.creating') : t('suppliers.createTitle')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
