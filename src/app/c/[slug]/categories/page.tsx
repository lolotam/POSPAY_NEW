'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Pencil, Trash2, FolderTree, Download, Upload } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { CategoryFormModal } from '@/components/modals'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import { Button } from '@/components/ui/button'
import {
  Pagination,
  StatusBadge,
  EmptyState,
  ConfirmModal,
} from '@/components/ui'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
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
  createdAt: string
}

export default function CategoriesPage() {
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [showModal, setShowModal] = useState(false)
  const [editingCategory, setEditingCategory] = useState<Category | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })

  const company = useCompanyOptional()
  const businessType = resolveBusinessType(company?.businessType)
  const categoryTerm = t(`business.${businessType}.category`)
  const categoriesTerm = t(`business.${businessType}.categories`)
  const addCategoryTerm = t(`business.${businessType}.addCategory`)
  const stockModuleTerm = t(`business.${businessType}.stockModule`)

  const {
    data: categories,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: fetchCategories,
  } = usePaginatedData<Category>({
    endpoint: '/api/categories',
    entityType: 'category',
    storageKey: 'categories-page-size',
  })

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/categories/${deleteConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        fetchCategories()
        toast.success(t('categories.deletedSuccess'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('categories.deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting category:', error)
      toast.error(t('categories.deleteFailed'))
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleEdit(category: Category) {
    setEditingCategory(category)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingCategory(null)
  }

  if (loading && categories.length === 0) {
    return <PageLoading text={t('categories.loading')} />
  }

  return (
    <ListPageLayout
      module={stockModuleTerm}
      moduleHref="/stock"
      title={categoryTerm}
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={openImport}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            <Upload size={16} />
            {t('common.importAction')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={openExport}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            <Download size={16} />
            {t('common.exportAction')}
          </Button>
          <Button
            type="button"
            onClick={() => setShowModal(true)}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Plus size={16} />
            {addCategoryTerm}
          </Button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchCategories}
      searchPlaceholder={t('categories.searchPlaceholder')}
    >
      <div className="bg-pp-surface rounded border list-container-xl overflow-x-auto">
        <div>
          <table className="w-full text-xs md:text-sm">
            <caption className="sr-only">{t('categories.tableCaption')}</caption>
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('categories.columnName')}</th>
                <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('categories.columnParent')}</th>
                <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('common.status')}</th>
                <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={4}>
                    <EmptyState
                      icon={<FolderTree size={24} />}
                      title={search
                        ? t('categories.noMatch', { categories: categoriesTerm.toLowerCase() })
                        : t('categories.empty', { categories: categoriesTerm.toLowerCase() })}
                      description={search ? t('categories.searchHint') : t('categories.firstCategoryHint')}
                      action={
                        !search && (
                          <Button
                            type="button"
                            onClick={() => setShowModal(true)}
                            size="sm"
                            className="h-auto min-h-[44px] xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                          >
                            <Plus size={16} className="me-1" />
                            {addCategoryTerm}
                          </Button>
                        )
                      }
                    />
                  </td>
                </tr>
              ) : (
                categories.map((category) => (
                  <tr key={category.id} className="hover:bg-pp-surface-2 transition-colors">
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      <div className="font-medium text-pp-fg">{category.name}</div>
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      {category.parent ? (
                        <div className="flex items-center gap-1.5 text-sm text-pp-fg-soft">
                          <FolderTree size={14} className="text-pp-fg-muted" />
                          {category.parent.name}
                        </div>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center text-[12px] md:text-sm whitespace-nowrap">
                      <StatusBadge status={category.isActive ? 'active' : 'inactive'} size="sm" />
                    </td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => handleEdit(category)}
                        aria-label={t('categories.editCategory', { name: category.name })}
                        className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-fg-muted hover:text-pp-primary hover:bg-pp-info-soft dark:hover:bg-pp-info-soft dark:hover:text-pp-primary"
                      >
                        <Pencil size={16} />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setDeleteConfirm({ open: true, id: category.id, name: category.name })}
                        aria-label={t('categories.deleteCategory', { name: category.name })}
                        className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft ms-1 dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger"
                      >
                        <Trash2 size={16} />
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t px-4 pagination-sticky"
        />
      </div>

      <CategoryFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSaved={() => {
          fetchCategories()
          handleCloseModal()
        }}
        editCategory={editingCategory}
      />

      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title={t('categories.deleteTitle', { category: categoryTerm })}
        message={t('categories.deleteConfirmMessage', { name: deleteConfirm.name })}
        confirmText={tCommon('delete')}
        variant="danger"
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="categories"
        currentFilters={{ search }}
      />

      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        defaultEntity="categories"
        onComplete={() => fetchCategories()}
      />
    </ListPageLayout>
  )
}
