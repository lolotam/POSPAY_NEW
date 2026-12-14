'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { Folder, FolderTree, AlertTriangle } from 'lucide-react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessType = (typeof BUSINESS_TYPES)[number]

/** The terminology map falls back to retail, so the terms do the same. */
function resolveBusinessType(value: string | null | undefined): BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value ?? '')
    ? (value as BusinessType)
    : 'retail'
}

interface Category {
  id: string
  name: string
  parentId: string | null
  isActive: boolean
  parent?: { id: string; name: string } | null
}

interface CategoryFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (category: Category) => void
  editCategory?: Category | null
  initialName?: string
  initialParentId?: string
}

export function CategoryFormModal({
  isOpen,
  onClose,
  onSaved,
  editCategory = null,
  initialName = '',
  initialParentId = '',
}: CategoryFormModalProps) {
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')
  const tUi = useTranslations('ui')
  const company = useCompanyOptional()
  const businessType = resolveBusinessType(company?.businessType)
  const categoryTerm = t(`business.${businessType}.category`)
  const categoriesTerm = t(`business.${businessType}.categories`)
  const newCategoryTerm = t(`business.${businessType}.newCategory`)
  const parentCategoryTerm = t(`business.${businessType}.parentCategory`)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [categories, setCategories] = useState<Category[]>([])
  const [formData, setFormData] = useState({
    name: '',
    parentId: '',
    isActive: true,
  })

  // Fetch categories for parent selection
  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/categories?all=true')
      if (res.ok) {
        const data = await res.json()
        setCategories(Array.isArray(data) ? data : data.data || [])
      }
    } catch (error) {
      console.error('Error fetching categories:', error)
    }
  }, [])

  // Initialize form when modal opens
  useEffect(() => {
    if (isOpen) {
      fetchCategories()
      if (editCategory) {
        setFormData({
          name: editCategory.name,
          parentId: editCategory.parentId || '',
          isActive: editCategory.isActive,
        })
      } else {
        setFormData({
          name: initialName,
          parentId: initialParentId,
          isActive: true,
        })
      }
      setError('')
    }
  }, [isOpen, editCategory, initialName, initialParentId, fetchCategories])

  // Filter out current category and its children from parent options (to prevent circular references)
  const availableParentCategories = useMemo(() => {
    if (!editCategory) return categories

    // Get all descendant IDs to exclude
    const getDescendantIds = (parentId: string): string[] => {
      const children = categories.filter(c => c.parentId === parentId)
      return [parentId, ...children.flatMap(c => getDescendantIds(c.id))]
    }

    const excludeIds = getDescendantIds(editCategory.id)
    return categories.filter(c => !excludeIds.includes(c.id))
  }, [categories, editCategory])

  // Build hierarchical category tree for display
  const categoryTree = useMemo(() => {
    const rootCategories = availableParentCategories.filter(c => !c.parentId)
    const childrenMap = new Map<string, Category[]>()

    availableParentCategories.forEach(c => {
      if (c.parentId) {
        const children = childrenMap.get(c.parentId) || []
        children.push(c)
        childrenMap.set(c.parentId, children)
      }
    })

    const buildTree = (parent: Category, level: number): { category: Category; level: number }[] => {
      const result: { category: Category; level: number }[] = [{ category: parent, level }]
      const children = childrenMap.get(parent.id) || []
      children.forEach(child => {
        result.push(...buildTree(child, level + 1))
      })
      return result
    }

    const tree: { category: Category; level: number }[] = []
    rootCategories.forEach(root => {
      tree.push(...buildTree(root, 0))
    })
    return tree
  }, [availableParentCategories])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.name.trim()) {
      setError(t('categories.nameRequired', { category: categoryTerm }))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editCategory ? `/api/categories/${editCategory.id}` : '/api/categories'
      const method = editCategory ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          parentId: formData.parentId || null,
          isActive: formData.isActive,
        }),
      })

      if (res.ok) {
        const category = await res.json()
        toast.success(editCategory
          ? t('categories.updatedSuccess', { category: categoryTerm })
          : t('categories.createdSuccess', { category: categoryTerm }))
        onSaved(category)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || (editCategory
          ? t('categories.updateFailed', { category: categoryTerm.toLowerCase() })
          : t('categories.createFailed', { category: categoryTerm.toLowerCase() })))
      }
    } catch (err) {
      console.error('Error saving category:', err)
      setError(editCategory
        ? t('categories.updateFailed', { category: categoryTerm.toLowerCase() })
        : t('categories.createFailed', { category: categoryTerm.toLowerCase() }))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({
      name: '',
      parentId: '',
      isActive: true,
    })
    setError('')
    onClose()
  }

  // Get parent category name for display
  const selectedParent = categories.find(c => c.id === formData.parentId)

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editCategory ? t('categories.editTitle', { category: categoryTerm }) : newCategoryTerm}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-6">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm flex items-center gap-2">
            <AlertTriangle size={16} />
            {error}
          </div>
        )}

        {/* Category Name */}
        <div>
          <label className="block text-sm font-medium mb-1">
            <Folder size={14} className="inline me-1" />
            {t('categories.nameLabel', { category: categoryTerm })} <span className="text-pp-danger">*</span>
          </label>
          <Input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
            placeholder={t(`business.${businessType}.namePlaceholder`)}
            autoFocus
          />
        </div>

        {/* Parent Category */}
        <div>
          <label className="block text-sm font-medium mb-1">
            <FolderTree size={14} className="inline me-1" />
            {parentCategoryTerm}
          </label>
          <select
            value={formData.parentId}
            onChange={(e) => setFormData(prev => ({ ...prev, parentId: e.target.value }))}
            className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
          >
            <option value="">{t('categories.noParentOption')}</option>
            {categoryTree.map(({ category, level }) => (
              <option key={category.id} value={category.id}>
                {'—'.repeat(level)} {category.name}
              </option>
            ))}
          </select>
          {selectedParent && (
            <p className="text-xs text-pp-fg-muted mt-1">
              {t('categories.subCategoryHint', { name: selectedParent.name })}
            </p>
          )}
        </div>

        {/* Status (in edit mode or for advanced creation) */}
        {editCategory && (
          <div className="flex items-center justify-between p-4 border rounded">
            <div>
              <label className="block text-sm font-medium">{t('categories.statusLabel', { category: categoryTerm })}</label>
              <p className="text-xs text-pp-fg-muted">
                {t('categories.inactiveHint', { categories: categoriesTerm.toLowerCase() })}
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={formData.isActive}
                onChange={(e) => setFormData(prev => ({ ...prev, isActive: e.target.checked }))}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-pp-surface-3 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-pp-ring rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-pp-surface after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-pp-surface after:border-pp-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-pp-primary"></div>
              <span className="ms-3 text-sm font-medium text-pp-fg-soft">
                {formData.isActive ? tUi('status.active') : tUi('status.inactive')}
              </span>
            </label>
          </div>
        )}

        {/* Hierarchy Preview */}
        {formData.parentId && (
          <div className="p-3 bg-pp-info-soft rounded">
            <p className="text-sm text-pp-primary font-medium">{t('categories.hierarchyLabel', { category: categoryTerm })}</p>
            <p className="text-xs text-pp-primary mt-1">
              {selectedParent?.name} → {formData.name || t('categories.newCategoryLabel')}
            </p>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {tCommon('cancel')}
          </Button>
          <Button
            type="submit"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {saving
              ? t('categories.saving')
              : editCategory
                ? t('categories.updateTitle', { category: categoryTerm })
                : t('categories.createTitle', { category: categoryTerm })}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
