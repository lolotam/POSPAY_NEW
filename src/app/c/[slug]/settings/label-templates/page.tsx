'use client'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { Plus, Star, Trash2, MoreHorizontal } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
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

export default function LabelTemplatesPage() {
  const t = useTranslations('inventory')
  const tNav = useTranslations('nav')
  const tCommon = useTranslations('common')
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
        toast.success(t('labelTemplates.defaultUpdated'))
      } else {
        toast.error(t('labelTemplates.setDefaultFailed'))
      }
    } catch {
      toast.error(t('labelTemplates.setDefaultFailed'))
    }
  }

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/label-templates/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('labelTemplates.deleted'))
      } else {
        toast.error(t('labelTemplates.deleteFailed'))
      }
    } catch {
      toast.error(t('labelTemplates.deleteFailed'))
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  const filtered = templates.filter(tpl =>
    !search || tpl.name.toLowerCase().includes(search.toLowerCase())
  )

  if (loading && templates.length === 0) {
    return <PageLoading text={t('labelTemplates.loading')} />
  }

  return (
    <ListPageLayout
      module={tNav('settings')}
      moduleHref="/settings"
      title={tNav('labels.labelTemplates')}
      actionContent={
        <Link
          href={`/c/${tenantSlug}/settings/label-templates/new`}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('labelTemplates.newTemplate')}
        </Link>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchTemplates}
      searchPlaceholder={t('labelTemplates.searchPlaceholder')}
    >
      <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto list-container-xl">
        <table className="w-full text-[12px] md:text-sm">
          <caption className="sr-only">{t('labelTemplates.tableCaption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('labelTemplates.columnName')}</th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('labelTemplates.columnSize')}</th>
              <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('labelTemplates.columnElements')}</th>
              <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('labelTemplates.columnDefault')}</th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[12px] md:text-sm text-pp-fg-muted">
                  {search ? t('labelTemplates.emptySearch') : t('labelTemplates.empty')}
                </td>
              </tr>
            ) : (
              filtered.map((tpl) => (
                <tr key={tpl.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                    <Link
                      href={`/c/${tenantSlug}/settings/label-templates/${tpl.id}`}
                      className="text-pp-accent hover:underline font-medium"
                    >
                      {tpl.name}
                    </Link>
                    {tpl.description && (
                      <div className="text-xs text-pp-fg-muted mt-0.5">{tpl.description}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[12px] md:text-sm text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{parseFloat(tpl.widthMm)} x {parseFloat(tpl.heightMm)} {t('labels.sizeUnit')}</bdi>
                  </td>
                  <td className="px-4 py-3 text-center text-[12px] md:text-sm text-pp-fg-soft">
                    {Array.isArray(tpl.elements) ? tpl.elements.length : 0}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {tpl.isDefault ? (
                      <Star size={16} className="text-pp-warning fill-current inline" aria-label={t('labelTemplates.defaultBadge')} />
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSetDefault(tpl.id)}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-pp-fg-muted hover:text-pp-warning rounded"
                        title={t('labelTemplates.setDefault')}
                        aria-label={t('labelTemplates.setDefault')}
                      >
                        <Star size={16} className="inline" />
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-1">
                      <Link
                        href={`/c/${tenantSlug}/settings/label-templates/${tpl.id}`}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-accent rounded"
                        title={t('labelTemplates.edit')}
                        aria-label={t('labelTemplates.edit')}
                      >
                        <MoreHorizontal size={18} />
                      </Link>
                      <button
                        type="button"
                        onClick={() => setDeleteId(tpl.id)}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-danger rounded"
                        title={tCommon('delete')}
                        aria-label={tCommon('delete')}
                      >
                        <Trash2 size={18} />
                      </button>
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
        title={t('labelTemplates.deleteTitle')}
        message={t('labelTemplates.deleteMessage')}
        confirmText={tCommon('delete')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
