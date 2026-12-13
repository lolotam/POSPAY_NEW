'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { CategoryModal } from './CategoryModal'

interface Category {
  id: string
  name: string
}

interface ItemModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (item: { id: string; name: string; sellingPrice: string; taxTemplateId?: string | null }) => void
  categories: Category[]
  onCategoriesUpdated?: () => void
  initialName?: string
  initialCategoryId?: string
}

export function ItemModal({
  isOpen,
  onClose,
  onCreated,
  categories,
  onCategoriesUpdated,
  initialName = '',
  initialCategoryId = '',
}: ItemModalProps) {
  const t = useTranslations('sales')
  const { currency } = useCurrency()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [localCategories, setLocalCategories] = useState<Category[]>(categories || [])
  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [pendingCategoryName, setPendingCategoryName] = useState('')
  const [formData, setFormData] = useState({
    name: initialName,
    sku: '',
    barcode: '',
    categoryId: initialCategoryId,
    costPrice: '',
    sellingPrice: '',
    currentStock: '0',
    minStock: '0',
    unit: 'pcs',
  })

  useEffect(() => {
    setLocalCategories(categories || [])
  }, [categories])

  useEffect(() => {
    if (isOpen) {
      setFormData({
        name: initialName,
        sku: '',
        barcode: '',
        categoryId: initialCategoryId,
        costPrice: '',
        sellingPrice: '',
        currentStock: '0',
        minStock: '0',
        unit: 'pcs',
      })
      setError('')
    }
  }, [isOpen, initialName, initialCategoryId])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')

    try {
      const res = await fetch('/api/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          categoryId: formData.categoryId || null,
          costPrice: formData.costPrice ? parseFloat(formData.costPrice) : 0,
          sellingPrice: parseFloat(formData.sellingPrice),
          currentStock: parseFloat(formData.currentStock) || 0,
          minStock: parseFloat(formData.minStock) || 0,
        }),
      })

      if (res.ok) {
        const item = await res.json()
        onCreated(item)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('itemModal.failedToCreate'))
      }
    } catch {
      setError(t('itemModal.failedToCreate'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({
      name: '',
      sku: '',
      barcode: '',
      categoryId: '',
      costPrice: '',
      sellingPrice: '',
      currentStock: '0',
      minStock: '0',
      unit: 'pcs',
    })
    setError('')
    onClose()
  }

  return (
    <>
      <Modal isOpen={isOpen} onClose={handleClose} title={t('itemModal.title')} size="lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-sm font-medium mb-1">{t('itemModal.name')}</label>
              <Input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                placeholder={t('itemModal.namePlaceholder')}
                required
                autoFocus
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.category')}</label>
              <CreatableSelect
                options={localCategories.map(c => ({ value: c.id, label: c.name }))}
                value={formData.categoryId}
                onChange={(value) => setFormData({ ...formData, categoryId: value })}
                onCreateNew={(name) => {
                  setPendingCategoryName(name)
                  setShowCategoryModal(true)
                }}
                placeholder={t('itemModal.selectCategory')}
                createLabel={t('itemModal.addCategory')}
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.unit')}</label>
              <select
                value={formData.unit}
                onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              >
                <option value="pcs">{t('itemModal.unitPieces')}</option>
                <option value="kg">{t('itemModal.unitKilogram')}</option>
                <option value="g">{t('itemModal.unitGram')}</option>
                <option value="l">{t('itemModal.unitLiter')}</option>
                <option value="ml">{t('itemModal.unitMilliliter')}</option>
                <option value="m">{t('itemModal.unitMeter')}</option>
                <option value="box">{t('itemModal.unitBox')}</option>
                <option value="set">{t('itemModal.unitSet')}</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.sku')}</label>
              <Input
                type="text"
                value={formData.sku}
                onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                placeholder={t('itemModal.skuPlaceholder')}
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.barcode')}</label>
              <Input
                type="text"
                value={formData.barcode}
                onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                placeholder={t('itemModal.barcodePlaceholder')}
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.costPrice')}</label>
              <Input
                type="number"
                min="0"
                step={moneyInputStep(currency)}
                value={formData.costPrice}
                onChange={(e) => setFormData({ ...formData, costPrice: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                placeholder={moneyText(0, currency)}
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.sellingPrice')}</label>
              <Input
                type="number"
                min="0"
                step={moneyInputStep(currency)}
                value={formData.sellingPrice}
                onChange={(e) => setFormData({ ...formData, sellingPrice: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                placeholder={moneyText(0, currency)}
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.currentStock')}</label>
              <Input
                type="number"
                min="0"
                value={formData.currentStock}
                onChange={(e) => setFormData({ ...formData, currentStock: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">{t('itemModal.minStockAlert')}</label>
              <Input
                type="number"
                min="0"
                value={formData.minStock}
                onChange={(e) => setFormData({ ...formData, minStock: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              {t('itemModal.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {saving ? t('itemModal.creating') : t('itemModal.createItem')}
            </Button>
          </div>
        </form>
      </Modal>

      <CategoryModal
        isOpen={showCategoryModal}
        onClose={() => {
          setShowCategoryModal(false)
          setPendingCategoryName('')
        }}
        onCreated={(category) => {
          setLocalCategories([...localCategories, category])
          setFormData({ ...formData, categoryId: category.id })
          onCategoriesUpdated?.()
        }}
        initialName={pendingCategoryName}
      />
    </>
  )
}
