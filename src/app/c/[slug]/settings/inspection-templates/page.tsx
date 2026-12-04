'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ClipboardList, Copy, Eye, EyeOff, ChevronDown, ChevronRight, Loader2 } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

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
  const [templates, setTemplates] = useState<InspectionTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [expandedTemplate, setExpandedTemplate] = useState<string | null>(null)
  const [showCloneModal, setShowCloneModal] = useState(false)
  const [cloningTemplate, setCloningTemplate] = useState<InspectionTemplate | null>(null)
  const [cloneName, setCloneName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const fetchTemplates = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (showInactive) params.set('includeInactive', 'true')
      const res = await fetch(`/api/inspection-templates?${params}`)
      if (res.ok) {
        const data = await res.json()
        setTemplates(data)
      } else {
        toast.error('Failed to load inspection templates')
      }
    } catch (error) {
      console.error('Error fetching templates:', error)
      toast.error('Failed to load inspection templates')
    } finally {
      setLoading(false)
    }
  }, [showInactive])

  // Real-time updates via WebSocket
  useRealtimeData(fetchTemplates, { entityType: 'inspection-template', refreshOnMount: false })

  useEffect(() => {
    fetchTemplates()
  }, [fetchTemplates])

  async function handleClone() {
    if (!cloningTemplate) return
    if (!cloneName.trim()) {
      toast.error('Name is required')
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
        toast.success('Template cloned successfully')
        setShowCloneModal(false)
        setCloningTemplate(null)
        setCloneName('')
        fetchTemplates()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to clone template')
      }
    } catch {
      toast.error('Error cloning template')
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
        toast.success(template.isActive ? 'Template deactivated' : 'Template activated')
        fetchTemplates()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update')
      }
    } catch {
      toast.error('Error updating template')
    }
  }

  function openCloneModal(template: InspectionTemplate) {
    setCloningTemplate(template)
    setCloneName(`${template.name} (Copy)`)
    setShowCloneModal(true)
  }

  const systemTemplates = templates.filter(t => !t.tenantId)
  const customTemplates = templates.filter(t => t.tenantId)

  return (
    <ListPageLayout
      module="Settings"
      moduleHref="/settings"
      title="Inspection Template"
      actionContent={
        <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-sm text-pp-fg-soft">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
            className="rounded border-pp-border-strong accent-pp-accent"
          />
          Show inactive
        </label>
      }
      onRefresh={fetchTemplates}
    >
      <div className="p-4 overflow-y-auto flex-1">
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
        </div>
      ) : (
        <>
          {/* System Templates */}
          {systemTemplates.length > 0 && (
            <div className="mb-8">
              <h2 className="text-lg font-semibold text-pp-fg mb-4">System Default Templates</h2>
              <p className="text-sm text-pp-fg-muted mb-4">
                Clone these templates to customize for your business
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
            <h2 className="text-lg font-semibold text-pp-fg mb-4">Custom Templates</h2>
            {customTemplates.length === 0 ? (
              <div className="bg-pp-surface-2 border border-dashed border-pp-border-strong rounded-md p-8 text-center">
                <ClipboardList size={32} className="mx-auto mb-3 text-pp-fg-muted" />
                <p className="text-pp-fg-muted">No custom templates yet</p>
                <p className="text-sm text-pp-fg-muted mt-1">
                  Clone a system template to customize it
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
        title="Clone Template"
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setShowCloneModal(false)
                setCloningTemplate(null)
              }}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleClone}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Cloning...
                </span>
              ) : (
                'Clone Template'
              )}
            </Button>
          </div>
        }
      >
        {cloningTemplate && (
          <div className="space-y-4">
            <p className="text-sm text-pp-fg-muted">
              Create a copy of &ldquo;{cloningTemplate.name}&rdquo; that you can customize
            </p>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                New Template Name
              </label>
              <Input
                type="text"
                value={cloneName}
                onChange={(e) => setCloneName(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder="Enter template name"
              />
            </div>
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
  const totalItems = template.categories.reduce((sum, cat) => sum + cat.items.length, 0)

  return (
    <div className={`bg-pp-surface border border-pp-border rounded-md overflow-hidden ${!template.isActive ? 'opacity-50' : ''}`}>
      <div className="p-4 flex items-center gap-2 sm:gap-4">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-label={isExpanded ? 'Collapse template' : 'Expand template'}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 hover:bg-pp-surface-2 rounded text-pp-fg-soft"
        >
          {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} className="rtl:-scale-x-100" />}
        </button>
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
            <span className={`text-xs px-2 py-0.5 rounded ${
              template.inspectionType === 'check_in'
                ? 'bg-pp-success-soft text-pp-success'
                : 'bg-pp-info-soft text-pp-info'
            }`}>
              {template.inspectionType === 'check_in' ? 'Check-in' : 'Check-out'}
            </span>
            {isCustom && (
              <span className="text-xs bg-pp-accent-soft text-pp-accent-soft-fg px-2 py-0.5 rounded">
                Custom
              </span>
            )}
          </div>
          <p className="text-sm text-pp-fg-muted">
            {template.categories.length} categories, {totalItems} items
          </p>
        </div>
        <button
          type="button"
          onClick={onClone}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
          title="Clone template"
          aria-label="Clone template"
        >
          <Copy size={18} />
        </button>
        {onToggleActive && (
          <button
            type="button"
            onClick={onToggleActive}
            className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 rounded ${
              template.isActive
                ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                : 'text-pp-success hover:bg-pp-success-soft'
            }`}
            title={template.isActive ? 'Deactivate' : 'Activate'}
            aria-label={template.isActive ? 'Deactivate' : 'Activate'}
          >
            {template.isActive ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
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
                      <span className={`w-1.5 h-1.5 rounded-full ${
                        item.isRequired ? 'bg-pp-danger' : 'bg-pp-border-strong'
                      }`} />
                      <span className="truncate">{item.itemName}</span>
                      {item.itemType !== 'checkbox' && (
                        <span className="text-pp-fg-muted">({item.itemType})</span>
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
