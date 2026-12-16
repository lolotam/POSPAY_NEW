'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Pagination } from '@/components/ui/pagination'
import { TemplateEditor } from '@/components/notifications'
import { usePaginatedData } from '@/hooks'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { translateDynamic } from '@/components/notifications'

interface Template {
  id: string
  name: string
  channel: 'sms' | 'email' | 'both'
  triggerEvent?: string | null
  isAutoTrigger: boolean
  smsContent?: string | null
  emailSubject?: string | null
  emailBody?: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}

/** The channels a template can be filtered by. */
const CHANNELS = ['all', 'sms', 'email', 'both'] as const

export default function TemplatesPage() {
  const t = useTranslations('notificationSettings')
  const tNav = useTranslations('nav')
  const [channelFilter, setChannelFilter] = useState<string>('all')
  const [showEditor, setShowEditor] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null)

  const {
    data: templates,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Template>({
    endpoint: '/api/notification-templates',
    entityType: 'notification-template',
    storageKey: 'notification-templates-page-size',
    additionalParams: {
      channel: channelFilter !== 'all' ? channelFilter : '',
    },
  })

  const handleCreate = () => {
    setEditingTemplate(null)
    setShowEditor(true)
  }

  const handleEdit = (template: Template) => {
    setEditingTemplate(template)
    setShowEditor(true)
  }

  const handleDelete = async (id: string) => {
    if (!confirm(t('templates.confirmDelete'))) return

    try {
      const res = await fetch(`/api/notification-templates/${id}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        refresh()
      }
    } catch (error) {
      console.error('Failed to delete template:', error)
    }
  }

  const handleSave = async (template: Omit<Template, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => {
    const isEdit = !!template.id

    const res = await fetch(
      isEdit ? `/api/notification-templates/${template.id}` : '/api/notification-templates',
      {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(template),
      }
    )

    if (!res.ok) {
      throw new Error(t('templatesPage.saveFailed'))
    }

    refresh()
  }

  const getChannelBadge = (channel: string) => {
    const styles: Record<string, string> = {
      sms: 'bg-pp-info-soft text-pp-info',
      email: 'bg-pp-accent-soft text-pp-accent-soft-fg',
      both: 'bg-pp-success-soft text-pp-success',
    }
    return (
      <span className={`px-2 py-1 rounded-full text-xs font-medium ${styles[channel]}`}>
        {translateDynamic(t, `templates.channelLabels.${channel}`, channel)}
      </span>
    )
  }

  return (
    <ListPageLayout
      module={tNav('settings')}
      moduleHref="/settings"
      title={t('templates.title')}
      actionButton={{ label: t('templates.create'), onClick: handleCreate }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('templates.searchPlaceholder')}
      filterContent={
        <>
          <select
            aria-label={t('templates.title')}
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface text-pp-fg"
          >
            {CHANNELS.map((value) => (
              <option key={value} value={value}>
                {translateDynamic(t, `templates.channelLabels.${value}`, value)}
              </option>
            ))}
          </select>
          {channelFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setChannelFilter('all')}
              aria-label={t('templates.clearChannel')}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5"
            >
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="list-container-xl">
          {loading ? (
            <div className="p-8 text-center text-pp-fg-muted">{t('templates.loading')}</div>
          ) : templates.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-pp-fg-muted">
                {search || channelFilter !== 'all' ? t('templates.noMatch') : t('templates.empty')}
              </p>
              {!search && channelFilter === 'all' && (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-4 h-auto min-h-[44px] xl:min-h-0 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3"
                  onClick={handleCreate}
                >
                  {t('templates.createFirst')}
                </Button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-pp-border">
              {templates.map((template) => (
                <div
                  key={template.id}
                  className="p-4 hover:bg-pp-surface-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-medium text-pp-fg">{template.name}</h3>
                      {getChannelBadge(template.channel)}
                      {template.isAutoTrigger && template.triggerEvent && (
                        <span className="px-2 py-1 rounded-full text-xs bg-pp-warning-soft text-pp-warning">
                          {t('templates.auto', { event: template.triggerEvent.replace('.', ' ') })}
                        </span>
                      )}
                      {!template.isActive && (
                        <span className="px-2 py-1 rounded-full text-xs bg-pp-surface-2 text-pp-fg-soft">
                          {t('templates.inactive')}
                        </span>
                      )}
                    </div>

                    <div className="mt-1 text-sm text-pp-fg-muted">
                      {template.smsContent && (
                        <p className="truncate max-w-lg">
                          {t('templatesPage.smsPreview', { content: template.smsContent.substring(0, 60) })}
                        </p>
                      )}
                      {template.emailSubject && (
                        <p className="truncate max-w-lg">
                          {t('templatesPage.emailPreview', { subject: template.emailSubject })}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleEdit(template)}
                      className="h-auto min-h-[44px] xl:min-h-0 py-1.5 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3"
                    >
                      {t('templates.edit')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleDelete(template.id)}
                      className="h-auto min-h-[44px] xl:min-h-0 py-1.5 border-pp-border-strong bg-pp-surface text-pp-danger hover:bg-pp-danger-soft shadow-none active:bg-pp-danger-soft"
                    >
                      {t('templates.delete')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4"
        />
      </div>

      <TemplateEditor
        isOpen={showEditor}
        onClose={() => setShowEditor(false)}
        template={editingTemplate}
        onSave={handleSave}
      />
    </ListPageLayout>
  )
}
