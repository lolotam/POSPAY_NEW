'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { cn } from '@/lib/utils'

interface ChecklistItem {
  id: string
  itemName: string
  itemType: 'checkbox' | 'select' | 'text' | 'number'
  options: string | null
  isRequired: boolean
  sortOrder: number
}

interface Category {
  id: string
  name: string
  sortOrder: number
  items: ChecklistItem[]
}

interface VehicleType {
  id: string
  name: string
  bodyType: string
}

interface InspectionTemplate {
  id: string
  tenantId: string | null
  name: string
  description: string | null
  inspectionType: 'check_in' | 'check_out'
  isDefault: boolean
  isActive: boolean
  vehicleType: VehicleType | null
  categories: Category[]
}

export default function InspectionTemplatesPage() {
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const [templates, setTemplates] = useState<InspectionTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [expandedTemplate, setExpandedTemplate] = useState<string | null>(null)
  const [showCloneModal, setShowCloneModal] = useState(false)
  const [cloningTemplate, setCloningTemplate] = useState<InspectionTemplate | null>(null)
  const [cloneName, setCloneName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  /**
   * The sentence of a failed request. The routes of this screen keep their
   * legacy bodies, so the adapter reads the outcome of the body and the page
   * never shows the English sentence of the server.
   */
  const messageFor = useCallback(
    (body: unknown, status: number): string => {
      const descriptor = resolveErrorDescriptor(body)
      return descriptor ? describe(descriptor) : describeStatus(status)
    },
    [describe, describeStatus],
  )

  const fetchTemplates = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (showInactive) params.set('includeInactive', 'true')
      const res = await fetch(`/api/inspection-templates?${params}`)
      if (res.ok) {
        const data = await res.json()
        setTemplates(data)
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch (error) {
      console.error('Error fetching templates:', error)
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [showInactive, messageFor, describeNetwork])

  // Real-time updates via WebSocket
  useRealtimeData(fetchTemplates, { entityType: 'inspection-template', refreshOnMount: false })

  useEffect(() => {
    fetchTemplates()
  }, [fetchTemplates])

  async function handleClone() {
    if (!cloningTemplate) return
    if (!cloneName.trim()) {
      toast.error(t('inspectionTemplates.validation.nameRequired'))
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/inspection-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cloneFromId: cloningTemplate.id,
          name: cloneName,
        }),
      })

      if (res.ok) {
        toast.success(t('inspectionTemplates.toasts.cloned'))
        setShowCloneModal(false)
        setCloningTemplate(null)
        setCloneName('')
        fetchTemplates()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleActive(template: InspectionTemplate) {
    try {
      const res = await fetch(`/api/inspection-templates/${template.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !template.isActive }),
      })

      if (res.ok) {
        toast.success(
          template.isActive
            ? t('inspectionTemplates.toasts.deactivated')
            : t('inspectionTemplates.toasts.activated'),
        )
        fetchTemplates()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    }
  }

  function openCloneModal(template: InspectionTemplate) {
    setCloningTemplate(template)
    // The name of the copy is what the server stores, so the suffix stays as it is.
    setCloneName(`${template.name} (Copy)`)
    setShowCloneModal(true)
  }

  const systemTemplates = templates.filter((template) => !template.tenantId)
  const customTemplates = templates.filter((template) => template.tenantId)

  return (
    <ListPageLayout
      module={t('nav.settings')}
      moduleHref="/settings"
      title={t('inspectionTemplates.title')}
      actionContent={
        <label className="inline-flex min-h-[44px] cursor-pointer select-none items-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface px-3 py-2 text-pp-sm text-pp-fg-soft">
          <Checkbox
            checked={showInactive}
            onCheckedChange={(checked) => setShowInactive(checked === true)}
            className={hierarchyStyles.checkbox}
          >
            <CheckboxIndicator>
              <Check className="size-3.5" aria-hidden="true" />
            </CheckboxIndicator>
          </Checkbox>
          <span>{t('common.showInactive')}</span>
        </label>
      }
      onRefresh={fetchTemplates}
    >
      <div className="p-4 overflow-y-auto flex-1">
      {loading ? (
        <div
          role="status"
          aria-label={t('inspectionTemplates.loading')}
          className="flex flex-col items-center justify-center gap-2 py-12 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-8 animate-spin text-pp-fg-muted" aria-hidden="true" />
          <span>{t('inspectionTemplates.loading')}</span>
        </div>
      ) : (
        <>
          {/* System Templates */}
          {systemTemplates.length > 0 && (
            <div className="mb-8">
              <h2 className="text-lg font-semibold text-pp-fg mb-4">
                {t('inspectionTemplates.systemTemplatesTitle')}
              </h2>
              <p className="text-sm text-pp-fg-muted mb-4">
                {t('inspectionTemplates.systemTemplatesDescription')}
              </p>
              <div className="space-y-3">
                {systemTemplates.map((template) => (
                  <TemplateCard
                    key={template.id}
                    template={template}
                    isExpanded={expandedTemplate === template.id}
                    onToggleExpand={() => setExpandedTemplate(
                      expandedTemplate === template.id ? null : template.id
                    )}
                    onClone={() => openCloneModal(template)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Custom Templates */}
          <div>
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {t('inspectionTemplates.customTemplatesTitle')}
            </h2>
            {customTemplates.length === 0 ? (
              <div className="bg-pp-surface-2 border border-dashed border-pp-border-strong rounded-md p-8 text-center">
                <ClipboardList size={32} className="mx-auto mb-3 text-pp-fg-muted" aria-hidden="true" />
                <p className="text-pp-fg-muted">{t('inspectionTemplates.emptyTitle')}</p>
                <p className="text-sm text-pp-fg-muted mt-1">
                  {t('inspectionTemplates.emptyDescription')}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {customTemplates.map((template) => (
                  <TemplateCard
                    key={template.id}
                    template={template}
                    isExpanded={expandedTemplate === template.id}
                    onToggleExpand={() => setExpandedTemplate(
                      expandedTemplate === template.id ? null : template.id
                    )}
                    onClone={() => openCloneModal(template)}
                    onToggleActive={() => handleToggleActive(template)}
                    isCustom
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Clone Modal */}
      <Modal
        isOpen={showCloneModal && !!cloningTemplate}
        onClose={() => {
          if (submitting) return
          setShowCloneModal(false)
          setCloningTemplate(null)
        }}
        title={t('inspectionTemplates.cloneDialog.title')}
        size="sm"
        footer={
          <ModalFooter>
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={() => {
                setShowCloneModal(false)
                setCloningTemplate(null)
              }}
              disabled={submitting}
              className={hierarchyStyles.secondaryButton}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              data-variant="primary"
              pendingAnnouncement=""
              onClick={() => {
                void handleClone()
              }}
              disabled={submitting}
              aria-busy={submitting || undefined}
              className={hierarchyStyles.primaryButton}
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  <span>{t('inspectionTemplates.cloneDialog.cloning')}</span>
                </>
              ) : (
                <span>{t('inspectionTemplates.cloneDialog.submit')}</span>
              )}
            </Button>
          </ModalFooter>
        }
      >
        {cloningTemplate && (
          <div className="space-y-4">
            <p className="text-sm text-pp-fg-muted">
              {t('inspectionTemplates.cloneDialog.description', { name: cloningTemplate.name })}
            </p>
            <Field name="cloneName" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('inspectionTemplates.cloneDialog.nameLabel')}
              </FieldLabel>
              <Input
                value={cloneName}
                onValueChange={(value) => setCloneName(value)}
                className={hierarchyStyles.input}
                placeholder={t('inspectionTemplates.cloneDialog.namePlaceholder')}
              />
            </Field>
          </div>
        )}
      </Modal>
      </div>
    </ListPageLayout>
  )
}

function TemplateCard({
  template,
  isExpanded,
  onToggleExpand,
  onClone,
  onToggleActive,
  isCustom = false,
}: {
  template: InspectionTemplate
  isExpanded: boolean
  onToggleExpand: () => void
  onClone: () => void
  onToggleActive?: () => void
  isCustom?: boolean
}) {
  const t = useTranslations('settings')
  const totalItems = template.categories.reduce((sum, cat) => sum + cat.items.length, 0)

  return (
    <div className={cn(
      'bg-pp-surface border border-pp-border rounded-md overflow-hidden',
      !template.isActive && 'opacity-50',
    )}>
      <div className="p-4 flex items-center gap-2 sm:gap-4">
        <Button
          type="button"
          data-variant="secondary"
          pendingAnnouncement=""
          onClick={onToggleExpand}
          aria-label={isExpanded
            ? t('inspectionTemplates.actions.collapse')
            : t('inspectionTemplates.actions.expand')}
          aria-expanded={isExpanded}
          className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5')}
        >
          {isExpanded ? (
            <ChevronDown size={18} aria-hidden="true" />
          ) : (
            <ChevronRight size={18} className="rtl:-scale-x-100" aria-hidden="true" />
          )}
        </Button>
        <div className="w-10 h-10 shrink-0 bg-pp-info-soft rounded flex items-center justify-center">
          <ClipboardList size={20} className="text-pp-info" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-pp-fg truncate">{template.name}</span>
            {template.vehicleType && (
              <span className="text-xs bg-pp-surface-2 text-pp-fg-soft px-2 py-0.5 rounded">
                {template.vehicleType.name}
              </span>
            )}
            <span className={cn(
              'text-xs px-2 py-0.5 rounded',
              template.inspectionType === 'check_in'
                ? 'bg-pp-success-soft text-pp-success'
                : 'bg-pp-info-soft text-pp-info',
            )}>
              {template.inspectionType === 'check_in'
                ? t('inspectionTemplates.inspectionType.checkIn')
                : t('inspectionTemplates.inspectionType.checkOut')}
            </span>
            {isCustom && (
              <span className="text-xs bg-pp-accent-soft text-pp-accent-soft-fg px-2 py-0.5 rounded">
                {t('inspectionTemplates.customBadge')}
              </span>
            )}
          </div>
          <p className="text-sm text-pp-fg-muted">
            {t.rich('inspectionTemplates.summary', {
              categoriesText: String(template.categories.length),
              categoriesWord: t('inspectionTemplates.categoriesWord', {
                count: template.categories.length,
              }),
              itemsText: String(totalItems),
              itemsWord: t('inspectionTemplates.itemsWord', { count: totalItems }),
              bdi: (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
            })}
          </p>
        </div>
        <Button
          type="button"
          data-variant="secondary"
          pendingAnnouncement=""
          onClick={onClone}
          title={t('inspectionTemplates.actions.clone')}
          aria-label={t('inspectionTemplates.actions.clone')}
          className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5')}
        >
          <Copy size={18} aria-hidden="true" />
        </Button>
        {onToggleActive && (
          <Button
            type="button"
            data-variant="secondary"
            pendingAnnouncement=""
            onClick={onToggleActive}
            title={template.isActive
              ? t('inspectionTemplates.actions.deactivate')
              : t('inspectionTemplates.actions.activate')}
            aria-label={template.isActive
              ? t('inspectionTemplates.actions.deactivate')
              : t('inspectionTemplates.actions.activate')}
            className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5')}
          >
            {template.isActive ? (
              <EyeOff size={18} aria-hidden="true" />
            ) : (
              <Eye size={18} aria-hidden="true" />
            )}
          </Button>
        )}
      </div>

      {isExpanded && (
        <div className="border-t border-pp-border bg-pp-surface-2 p-4">
          {template.description && (
            <p className="text-sm text-pp-fg-soft mb-4">{template.description}</p>
          )}
          <div className="space-y-4">
            {template.categories.map((category) => (
              <div key={category.id} className="bg-pp-surface border border-pp-border rounded p-3">
                <h4 className="font-medium text-sm text-pp-fg mb-2">{category.name}</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {category.items.map((item) => (
                    <div key={item.id} className="text-xs text-pp-fg-soft flex items-center gap-1">
                      <span className={cn(
                        'w-1.5 h-1.5 rounded-full',
                        item.isRequired ? 'bg-pp-danger' : 'bg-pp-border-strong',
                      )} />
                      <span className="truncate">{item.itemName}</span>
                      {item.itemType !== 'checkbox' && (
                        <span className="text-pp-fg-muted">
                          (<bdi dir="ltr">{item.itemType}</bdi>)
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}