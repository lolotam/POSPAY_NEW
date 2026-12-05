'use client'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { Plus, Star, Trash2, MoreHorizontal } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { Button } from '@/components/ui/button'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'

interface LabelTemplate {
  id: string
  name: string
  description: string | null
  widthMm: string
  heightMm: string
  isDefault: boolean
  isActive: boolean
  createdAt: string
  elements: unknown[]
}

export default function BarcodeLabelTemplatesPage() {
  const { tenantSlug } = useCompany()
  const [templates, setTemplates] = useState<LabelTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const fetchTemplates = useCallback(async () => {
    try {
      const res = await fetch('/api/label-templates')
      if (res.ok) {
        const data = await res.json()
        setTemplates(data)
      }
    } catch (error) {
      console.error('Error fetching label templates:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useRealtimeData(fetchTemplates, { entityType: 'label-template' })

  async function handleSetDefault(id: string) {
    try {
      const res = await fetch(`/api/label-templates/${id}/set-default`, { method: 'POST' })
      if (res.ok) {
        toast.success('Default template updated')
      } else {
        toast.error('Failed to set default')
      }
    } catch {
      toast.error('Failed to set default')
    }
  }

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/label-templates/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success('Template deleted')
      } else {
        toast.error('Failed to delete template')
      }
    } catch {
      toast.error('Failed to delete template')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  const filtered = templates.filter(t =>
    !search || t.name.toLowerCase().includes(search.toLowerCase())
  )

  if (loading && templates.length === 0) {
    return <PageLoading text="Loading label templates..." />
  }

  return (
    <ListPageLayout
      module="Barcode & Labels"
      moduleHref="/barcode"
      title="Label Templates"
      actionContent={
        <Link
          href={`/c/${tenantSlug}/barcode/label-templates/new`}
          className="flex items-center gap-1.5 min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          New Template
        </Link>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchTemplates}
      searchPlaceholder="Search templates..."
    >
      <div className="bg-pp-surface rounded border border-pp-border min-h-[300px] max-h-[70dvh] overflow-auto">
        <table className="w-full text-xs md:text-sm">
          <caption className="sr-only">List of label templates</caption>
          <thead className="bg-pp-surface-2 sticky top-0 z-10">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Name</th>
              <th scope="col" className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Size</th>
              <th scope="col" className="px-4 py-3 text-center text-xs md:text-sm font-medium text-pp-fg-soft">Elements</th>
              <th scope="col" className="px-4 py-3 text-center text-xs md:text-sm font-medium text-pp-fg-soft">Default</th>
              <th scope="col" className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? 'No templates match your search' : 'No label templates yet. Create your first template!'}
                </td>
              </tr>
            ) : (
              filtered.map((t) => (
                <tr key={t.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-4 py-3 text-xs md:text-sm">
                    <Link
                      href={`/c/${tenantSlug}/barcode/label-templates/${t.id}`}
                      className="inline-flex items-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-primary hover:underline font-medium"
                    >
                      {t.name}
                    </Link>
                    {t.description && (
                      <div className="text-xs text-pp-fg-muted mt-0.5">{t.description}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs md:text-sm text-pp-fg-soft">
                    <bdi dir="ltr">{parseFloat(t.widthMm)} x {parseFloat(t.heightMm)} mm</bdi>
                  </td>
                  <td className="px-4 py-3 text-center text-xs md:text-sm text-pp-fg-soft tabular-nums">
                    {Array.isArray(t.elements) ? t.elements.length : 0}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {t.isDefault ? (
                      <Star size={16} className="text-pp-warning fill-pp-warning inline" />
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => handleSetDefault(t.id)}
                        className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-warning dark:hover:bg-pp-surface-2 dark:hover:text-pp-warning rounded"
                        title="Set as default"
                        aria-label="Set as default"
                      >
                        <Star size={16} className="inline" />
                      </Button>
                    )}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-1">
                      <Link
                        href={`/c/${tenantSlug}/barcode/label-templates/${t.id}`}
                        className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-primary rounded"
                        title="Edit"
                        aria-label="Edit"
                      >
                        <MoreHorizontal size={18} />
                      </Link>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setDeleteId(t.id)}
                        className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger rounded"
                        title="Delete"
                        aria-label="Delete"
                      >
                        <Trash2 size={18} />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Label Template"
        message="Are you sure you want to delete this template? This action cannot be undone."
        confirmText="Delete"
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
