'use client'

import { useState } from 'react'
import { Plus, Pencil, Trash2, FolderTree, Download, Upload } from 'lucide-react'
import { usePaginatedData, useTerminology } from '@/hooks'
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

interface Category {
  id: string
  name: string
  parentId: string | null
  isActive: boolean
  parent?: { id: string; name: string } | null
  createdAt: string
}

export default function CategoriesPage() {
  const t = useTerminology()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [showModal, setShowModal] = useState(false)
  const [editingCategory, setEditingCategory] = useState<Category | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })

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
        toast.success('Category deleted')
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete category')
      }
    } catch (error) {
      console.error('Error deleting category:', error)
      toast.error('Failed to delete category')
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
    return <PageLoading text="Loading categories..." />
  }

  return (
    <ListPageLayout
      module={t.stockModule}
      moduleHref="/stock"
      title={t.category}
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={openImport}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            <Upload size={16} />
            Import
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={openExport}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            <Download size={16} />
            Export
          </Button>
          <Button
            type="button"
            onClick={() => setShowModal(true)}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Plus size={16} />
            {t.addCategory}
          </Button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchCategories}
      searchPlaceholder="Search categories..."
    >
      <div className="bg-pp-surface rounded border list-container-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-xs md:text-sm">
          <caption className="sr-only">List of categories</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Name</th>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Parent</th>
              <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Status</th>
              <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {categories.length === 0 ? (
              <tr>
                <td colSpan={4}>
                  <EmptyState
                    icon={<FolderTree size={24} />}
                    title={search ? `No ${t.categories.toLowerCase()} found` : `No ${t.categories.toLowerCase()} yet`}
                    description={search ? 'Try adjusting your search terms' : 'Add your first category to organize your items'}
                    action={
                      !search && (
                        <Button
                          type="button"
                          onClick={() => setShowModal(true)}
                          size="sm"
                          className="h-auto min-h-[44px] xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                        >
                          <Plus size={16} className="me-1" />
                          {t.addCategory}
                        </Button>
                      )
                    }
                  />
                </td>
              </tr>
            ) : (
              categories.map((category) => (
                <tr key={category.id} className="hover:bg-pp-surface-2 transition-colors">
                  <td className="px-4 py-3">
                    <div className="font-medium text-pp-fg">{category.name}</div>
                  </td>
                  <td className="px-4 py-3">
                    {category.parent ? (
                      <div className="flex items-center gap-1.5 text-sm text-pp-fg-soft">
                        <FolderTree size={14} className="text-pp-fg-muted" />
                        {category.parent.name}
                      </div>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <StatusBadge status={category.isActive ? 'active' : 'inactive'} size="sm" />
                  </td>
                  <td className="px-4 py-3 text-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => handleEdit(category)}
                      aria-label={`Edit ${category.name}`}
                      className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-fg-muted hover:text-pp-primary hover:bg-pp-info-soft dark:hover:bg-pp-info-soft dark:hover:text-pp-primary"
                    >
                      <Pencil size={16} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeleteConfirm({ open: true, id: category.id, name: category.name })}
                      aria-label={`Delete ${category.name}`}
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
        title={`Delete ${t.category}`}
        message={`Are you sure you want to delete "${deleteConfirm.name}"? This action cannot be undone.`}
        confirmText="Delete"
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
