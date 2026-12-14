'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useEffectEvent, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ChevronLeft, ClipboardList, Car, Camera, FileText,
  Loader2, Trash2, Check
} from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { PageLoading } from '@/components/ui/loading-spinner'
import { attachmentUrlOf } from '@/lib/files/attachment-url'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import {
  ChecklistForm,
  ImageDiagramViewer,
  DamageMarkModal,
  SignaturePad,
  FuelGauge
} from '@/components/inspection'

interface WorkOrder {
  id: string
  orderNo: string
  vehicleId: string | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number | null
    licensePlate: string | null
    vehicleTypeId: string | null
    vehicleType: {
      id: string
      name: string
      bodyType: string
      wheelCount: number
    } | null
  } | null
}

interface DiagramView {
  id: string
  viewName: string
  imageUrl: string | null
  imageWidth: number | null
  imageHeight: number | null
}

interface ChecklistItem {
  id: string
  itemName: string
  itemType: 'checkbox' | 'select' | 'text' | 'number'
  options: string | null
  isRequired: boolean
}

interface Category {
  id: string
  name: string
  items: ChecklistItem[]
}

interface Template {
  id: string
  name: string
  categories: Category[]
}

interface DamageMark {
  id: string
  diagramViewId: string | null
  positionX: string
  positionY: string
  damageType: string
  severity: string
  description: string | null
  isPreExisting: boolean
}

interface Photo {
  id: string
  contentUrl?: string | null
  photoUrl?: string | null
  caption: string | null
  damageMarkId: string | null
  responseId: string | null
  createdAt: string
}

interface Response {
  checklistItemId: string
  response: 'ok' | 'concern' | 'fail' | 'na' | null
  value: string | null
  notes: string | null
}

interface Inspection {
  id: string
  inspectionType: 'check_in' | 'check_out'
  status: 'draft' | 'completed'
  fuelLevel: number | null
  odometerReading: string | null
  customerSignature: string | null
  notes: string | null
  template: Template | null
  diagramViews: DiagramView[]
}

type AutoServiceKey = Parameters<ReturnType<typeof useTranslations<'autoService'>>>[0]

const damageTypeKeys = new Map<string, AutoServiceKey>([
  ['scratch', 'inspection.damageValue.scratch'],
  ['dent', 'inspection.damageValue.dent'],
  ['crack', 'inspection.damageValue.crack'],
  ['rust', 'inspection.damageValue.rust'],
  ['paint', 'inspection.damageValue.paint'],
  ['broken', 'inspection.damageValue.broken'],
  ['missing', 'inspection.damageValue.missing'],
  ['other', 'inspection.damageValue.other'],
])

const severityKeys = new Map<string, AutoServiceKey>([
  ['minor', 'inspection.severityValue.minor'],
  ['moderate', 'inspection.severityValue.moderate'],
  ['severe', 'inspection.severityValue.severe'],
])

type TabType = 'checklist' | 'diagram' | 'photos' | 'summary'

export default function InspectionPage() {
  const t = useTranslations('autoService')
  const { describe } = useErrorDisplay()
  const params = useParams()
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const workOrderId = params.id as string
  const inspectionType = params.type as 'check_in' | 'check_out'

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [workOrder, setWorkOrder] = useState<WorkOrder | null>(null)
  const [inspection, setInspection] = useState<Inspection | null>(null)
  const [responses, setResponses] = useState<Response[]>([])
  const [damageMarks, setDamageMarks] = useState<DamageMark[]>([])
  const [photos, setPhotos] = useState<Photo[]>([])

  const [activeTab, setActiveTab] = useState<TabType>('checklist')
  const [activeView, setActiveView] = useState<string>('')

  // Damage mark modal state
  const [showDamageModal, setShowDamageModal] = useState(false)
  const [pendingMarkPosition, setPendingMarkPosition] = useState<{ x: number; y: number } | null>(null)
  const [editingMark, setEditingMark] = useState<DamageMark | null>(null)
  const [markProcessing, setMarkProcessing] = useState(false)

  // Summary form state
  const [fuelLevel, setFuelLevel] = useState(50)
  const [odometerReading, setOdometerReading] = useState('')
  const [notes, setNotes] = useState('')
  const [completing, setCompleting] = useState(false)

  const fetchWorkOrder = useCallback(async () => {
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}`)
      if (res.ok) {
        const data = await res.json()
        setWorkOrder(data)
        return data
      }
    } catch (error) {
      console.error('Error fetching work order:', error)
    }
    return null
  }, [workOrderId])

  const fetchOrCreateInspection = useCallback(async (onLoadError: () => void) => {
    try {
      // First try to get existing inspection
      const listRes = await fetch(`/api/work-orders/${workOrderId}/inspections`)
      if (listRes.ok) {
        const inspections = await listRes.json()
        const existing = inspections.find((i: Inspection) => i.inspectionType === inspectionType)

        if (existing) {
          // Fetch full inspection details
          const detailRes = await fetch(`/api/work-orders/${workOrderId}/inspections/${existing.id}`)
          if (detailRes.ok) {
            const data = await detailRes.json()
            setInspection(data)
            setFuelLevel(data.fuelLevel ?? 50)
            setOdometerReading(data.odometerReading || '')
            setNotes(data.notes || '')
            if (data.diagramViews?.length > 0) {
              setActiveView(data.diagramViews[0].id)
            }
            return data
          }
        } else {
          // Create new inspection
          const createRes = await fetch(`/api/work-orders/${workOrderId}/inspections`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ inspectionType }),
          })

          if (createRes.ok) {
            const newInspection = await createRes.json()
            // Fetch full details
            const detailRes = await fetch(`/api/work-orders/${workOrderId}/inspections/${newInspection.id}`)
            if (detailRes.ok) {
              const data = await detailRes.json()
              setInspection(data)
              if (data.diagramViews?.length > 0) {
                setActiveView(data.diagramViews[0].id)
              }
              return data
            }
          }
        }
      }
    } catch (error) {
      console.error('Error with inspection:', error)
      onLoadError()
    }
    return null
  }, [workOrderId, inspectionType])

  const fetchResponses = useCallback(async (inspectionId: string) => {
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspectionId}/responses`)
      if (res.ok) {
        const data = await res.json()
        setResponses(data)
      }
    } catch (error) {
      console.error('Error fetching responses:', error)
    }
  }, [workOrderId])

  const fetchDamageMarks = useCallback(async (inspectionId: string) => {
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspectionId}/damage-marks`)
      if (res.ok) {
        const data = await res.json()
        setDamageMarks(data)
      }
    } catch (error) {
      console.error('Error fetching damage marks:', error)
    }
  }, [workOrderId])

  const fetchPhotos = useCallback(async (inspectionId: string) => {
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspectionId}/photos`)
      if (res.ok) {
        const data = await res.json()
        setPhotos(data)
      }
    } catch (error) {
      console.error('Error fetching photos:', error)
    }
  }, [workOrderId])

  const showLoadError = useEffectEvent(() => toast.error(t('inspection.feedback.loadInspectionFailed')))

  useEffect(() => {
    async function loadData() {
      setLoading(true)
      await fetchWorkOrder()
      const insp = await fetchOrCreateInspection(() => showLoadError())
      if (insp) {
        await Promise.all([
          fetchResponses(insp.id),
          fetchDamageMarks(insp.id),
          fetchPhotos(insp.id),
        ])
      }
      setLoading(false)
    }
    loadData()
  }, [fetchWorkOrder, fetchOrCreateInspection, fetchResponses, fetchDamageMarks, fetchPhotos])

  // Handle response change
  async function handleResponseChange(itemId: string, data: { response?: 'ok' | 'concern' | 'fail' | 'na'; value?: string; notes?: string }) {
    if (!inspection) return

    // Optimistic update
    setResponses(prev => {
      const existing = prev.find(r => r.checklistItemId === itemId)
      if (existing) {
        return prev.map(r => r.checklistItemId === itemId ? { ...r, ...data } : r)
      }
      return [...prev, { checklistItemId: itemId, response: data.response || null, value: data.value || null, notes: data.notes || null }]
    })

    try {
      await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}/responses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checklistItemId: itemId, ...data }),
      })
    } catch (error) {
      console.error('Error saving response:', error)
      toast.error(t('inspection.feedback.saveResponseFailed'))
    }
  }

  // Handle adding damage mark
  function handleAddMark(position: { x: number; y: number }) {
    if (inspection?.status === 'completed') return
    setPendingMarkPosition(position)
    setEditingMark(null)
    setShowDamageModal(true)
  }

  function handleSelectMark(mark: DamageMark) {
    setEditingMark(mark)
    setPendingMarkPosition({ x: parseFloat(mark.positionX), y: parseFloat(mark.positionY) })
    setShowDamageModal(true)
  }

  async function handleSaveDamageMark(data: { damageType: string; severity: string; description: string; isPreExisting: boolean }) {
    if (!inspection || !pendingMarkPosition) return

    setMarkProcessing(true)
    try {
      if (editingMark) {
        // Update existing
        const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}/damage-marks`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ markId: editingMark.id, ...data }),
        })
        if (res.ok) {
          await fetchDamageMarks(inspection.id)
          toast.success(t('inspection.feedback.damageMarkUpdated'))
        }
      } else {
        // Create new
        const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}/damage-marks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            diagramViewId: activeView || null,
            positionX: pendingMarkPosition.x,
            positionY: pendingMarkPosition.y,
            ...data,
          }),
        })
        if (res.ok) {
          await fetchDamageMarks(inspection.id)
          toast.success(t('inspection.feedback.damageMarkAdded'))
        }
      }
      setShowDamageModal(false)
    } catch (error) {
      console.error('Error saving damage mark:', error)
      toast.error(t('inspection.feedback.saveDamageMarkFailed'))
    } finally {
      setMarkProcessing(false)
    }
  }

  async function handleDeleteDamageMark() {
    if (!inspection || !editingMark) return

    setMarkProcessing(true)
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}/damage-marks?markId=${editingMark.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        await fetchDamageMarks(inspection.id)
        toast.success(t('inspection.feedback.damageMarkDeleted'))
        setShowDamageModal(false)
      }
    } catch (error) {
      console.error('Error deleting damage mark:', error)
      toast.error(t('inspection.feedback.deleteDamageMarkFailed'))
    } finally {
      setMarkProcessing(false)
    }
  }

  // Handle photo upload
  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!inspection || !e.target.files?.length) return

    const file = e.target.files[0]
    const formData = new FormData()
    formData.append('file', file)

    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}/photos`, {
        method: 'POST',
        body: formData,
      })
      if (res.ok) {
        await fetchPhotos(inspection.id)
        toast.success(t('inspection.feedback.photoUploaded'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('inspection.feedback.uploadPhotoFailed'))
      }
    } catch (error) {
      console.error('Error uploading photo:', error)
      toast.error(t('inspection.feedback.uploadPhotoFailed'))
    }
    e.target.value = ''
  }

  async function handleDeletePhoto(photoId: string) {
    if (!inspection) return

    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}/photos?photoId=${photoId}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        await fetchPhotos(inspection.id)
        toast.success(t('inspection.feedback.photoDeleted'))
      }
    } catch (error) {
      console.error('Error deleting photo:', error)
      toast.error(t('inspection.feedback.deletePhotoFailed'))
    }
  }

  // Handle signature save
  async function handleSignatureSave(base64Image: string) {
    if (!inspection) return

    setSaving(true)
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerSignature: base64Image }),
      })
      if (res.ok) {
        setInspection(prev => prev ? { ...prev, customerSignature: base64Image } : null)
        toast.success(t('inspection.feedback.signatureSaved'))
      }
    } catch (error) {
      console.error('Error saving signature:', error)
      toast.error(t('inspection.feedback.saveSignatureFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Handle complete inspection
  async function handleComplete() {
    if (!inspection) return

    setCompleting(true)
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          status: 'completed',
          fuelLevel,
          odometerReading: odometerReading || null,
          notes: notes || null,
        }),
      })
      if (res.ok) {
        toast.success(t('inspection.feedback.inspectionCompleted'))
        router.push(`/c/${tenantSlug}/work-orders/${workOrderId}`)
      } else {
        // The refusal of the server is shown in the language of the screen.
        const data = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : t('inspection.feedback.completeInspectionFailed'))
      }
    } catch (error) {
      console.error('Error completing inspection:', error)
      toast.error(t('inspection.feedback.completeInspectionFailed'))
    } finally {
      setCompleting(false)
    }
  }

  // Save draft (fuel, odometer, notes)
  async function handleSaveDraft() {
    if (!inspection) return

    setSaving(true)
    try {
      await fetch(`/api/work-orders/${workOrderId}/inspections/${inspection.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fuelLevel,
          odometerReading: odometerReading || null,
          notes: notes || null,
        }),
      })
      toast.success(t('inspection.feedback.draftSaved'))
    } catch (error) {
      console.error('Error saving draft:', error)
      toast.error(t('inspection.feedback.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <PageLoading text={t('inspection.loading')} />
  }

  if (!workOrder || !inspection) {
    return (
      <div className="text-center py-12">
        <p className="text-pp-fg-muted">{t('inspection.feedback.loadInspectionFailed')}</p>
        <Link href={`/c/${tenantSlug}/work-orders/${workOrderId}`} className="text-pp-accent hover:underline mt-2 inline-block">
          {t('inspection.backToWorkOrder')}
        </Link>
      </div>
    )
  }

  const isCompleted = inspection.status === 'completed'
  const currentView = inspection.diagramViews?.find(v => v.id === activeView)
  const viewMarks = damageMarks.filter(m => m.diagramViewId === activeView || !m.diagramViewId)

  const totalItems = inspection.template?.categories.reduce((sum, cat) => sum + cat.items.length, 0) || 0
  const answeredItems = responses.filter(r => r.response || r.value).length

  // Hide diagram tab for 2-wheel vehicles
  const vehicleWheelCount = workOrder?.vehicle?.vehicleType?.wheelCount ?? 4
  const showDiagramTab = vehicleWheelCount >= 3

  // Check if diagram has an uploaded image
  const hasDiagramImage = currentView?.imageUrl != null

  const tabs: { id: TabType; labelKey: AutoServiceKey; icon: typeof ClipboardList }[] = [
    { id: 'checklist', labelKey: 'inspection.checklist', icon: ClipboardList },
    ...(showDiagramTab ? [{ id: 'diagram' as TabType, labelKey: 'inspection.damage' as AutoServiceKey, icon: Car }] : []),
    { id: 'photos', labelKey: 'inspection.photos', icon: Camera },
    { id: 'summary', labelKey: 'inspection.summary', icon: FileText },
  ]

  return (
    <div className="max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-4 mb-6">
        <Link
          href={`/c/${tenantSlug}/work-orders/${workOrderId}`}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 hover:bg-pp-surface-2 rounded"
          aria-label={t('inspection.backToWorkOrder')}
        >
          <ChevronLeft size={20} className="rtl:-scale-x-100" />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-bold text-pp-fg">
            {t(inspectionType === 'check_in' ? 'inspection.checkIn' : 'inspection.checkOut')}
          </h1>
          <p className="text-sm text-pp-fg-muted">
            <bdi dir="ltr">{workOrder.orderNo}</bdi> - {workOrder.vehicle?.licensePlate && <>[<bdi dir="ltr">{workOrder.vehicle.licensePlate}</bdi>] </>}
            {workOrder.vehicle?.year && `${workOrder.vehicle.year} `}
            {workOrder.vehicle?.make} {workOrder.vehicle?.model}
          </p>
        </div>
        {isCompleted ? (
          <span className="px-3 py-1 bg-pp-success-soft text-pp-success rounded-full text-sm font-medium">
            {t('inspection.completed')}
          </span>
        ) : (
          <span className="px-3 py-1 bg-pp-warning-soft text-pp-warning rounded-full text-sm font-medium">
            {t('inspection.inProgress')}
          </span>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-4 bg-pp-surface-2 p-1 rounded overflow-x-auto">
        {tabs.map(tab => {
          const Icon = tab.icon
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? 'bg-pp-surface text-pp-accent shadow-pp-xs'
                  : 'text-pp-fg-soft hover:text-pp-fg'
              }`}
            >
              <Icon size={18} />
              <span className="hidden sm:inline">{t(tab.labelKey)}</span>
              {tab.id === 'checklist' && totalItems > 0 && (
                <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                  answeredItems === totalItems ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-surface-3 text-pp-fg-soft'
                }`}>
                  {answeredItems}/{totalItems}
                </span>
              )}
              {tab.id === 'diagram' && damageMarks.length > 0 && (
                <span className="text-xs px-1.5 py-0.5 rounded-full bg-pp-warning-soft text-pp-warning">
                  {damageMarks.length}
                </span>
              )}
              {tab.id === 'photos' && photos.length > 0 && (
                <span className="text-xs px-1.5 py-0.5 rounded-full bg-pp-info-soft text-pp-info">
                  {photos.length}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Tab Content */}
      <div className="bg-pp-surface border border-pp-border rounded-md p-4">
        {/* Checklist Tab */}
        {activeTab === 'checklist' && (
          <div>
            {inspection.template?.categories && inspection.template.categories.length > 0 ? (
              <ChecklistForm
                categories={inspection.template.categories}
                responses={responses}
                onResponseChange={handleResponseChange}
                readonly={isCompleted}
              />
            ) : (
              <div className="text-center py-8 text-pp-fg-muted">
                <ClipboardList size={32} className="mx-auto mb-2 text-pp-fg-muted" />
                <p>{t('inspection.noChecklistTemplate')}</p>
                {!workOrder?.vehicle?.vehicleTypeId ? (
                  <p className="text-sm">{t('inspection.assignVehicleTypeInVehicles')}</p>
                ) : (
                  <p className="text-sm">{t('inspection.noVehicleTemplateSettings')}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Damage Diagram Tab */}
        {activeTab === 'diagram' && showDiagramTab && (
          <div>
            {hasDiagramImage && currentView?.imageUrl ? (
              <>
                {/* Diagram */}
                <ImageDiagramViewer
                  imageUrl={currentView.imageUrl}
                  imageWidth={currentView.imageWidth}
                  imageHeight={currentView.imageHeight}
                  damageMarks={viewMarks}
                  onAddMark={!isCompleted ? handleAddMark : undefined}
                  onSelectMark={handleSelectMark}
                  readonly={isCompleted}
                />

                {/* Damage marks list */}
                {damageMarks.length > 0 && (
                  <div className="mt-4">
                    <h3 className="font-medium mb-2 text-pp-fg">{t('inspection.damageMarkCount', { count: damageMarks.length, number: String(damageMarks.length) })}</h3>
                    <div className="space-y-2">
                      {damageMarks.map(mark => (
                        <div
                          key={mark.id}
                          className="min-h-[44px] xl:min-h-0 flex items-center gap-3 p-2 bg-pp-surface-2 rounded cursor-pointer hover:bg-pp-surface-3"
                          onClick={() => handleSelectMark(mark)}
                        >
                          <span className={`px-2 py-0.5 text-xs rounded ${
                            mark.severity === 'minor' ? 'bg-pp-warning-soft text-pp-warning' :
                            mark.severity === 'moderate' ? 'bg-pp-warning-soft text-pp-warning border border-pp-warning' :
                            'bg-pp-danger-soft text-pp-danger'
                          }`}>
                            {t(severityKeys.get(mark.severity) ?? 'inspection.storedValue', { value: mark.severity })}
                          </span>
                          <span className="text-sm capitalize text-pp-fg">{t(damageTypeKeys.get(mark.damageType) ?? 'inspection.storedValue', { value: mark.damageType })}</span>
                          {mark.isPreExisting && (
                            <span className="text-xs text-pp-fg-muted">{t('inspection.preExistingBadge')}</span>
                          )}
                          {mark.description && (
                            <span className="text-sm text-pp-fg-muted truncate flex-1">{mark.description}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="text-center py-8 text-pp-fg-muted">
                <Car size={32} className="mx-auto mb-2 text-pp-fg-muted" />
                <p className="font-medium">{t('inspection.noDiagram')}</p>
                {!workOrder?.vehicle?.vehicleTypeId ? (
                  <p className="text-sm mt-2">{t('inspection.assignVehicleTypeInVehicles')}</p>
                ) : (
                  <>
                    <p className="text-sm mt-2">
                      {t('inspection.uploadMasterDiagramSettings')}
                    </p>
                    <a
                      href={`/c/${tenantSlug}/settings/vehicle-types`}
                      className="inline-block mt-3 text-sm text-pp-accent hover:underline"
                    >
                      {t('inspection.goToVehicleTypes')}
                    </a>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Photos Tab */}
        {activeTab === 'photos' && (
          <div>
            {!isCompleted && (
              <div className="mb-4">
                <label className="min-h-[44px] flex items-center justify-center gap-2 p-4 border-2 border-dashed border-pp-border-strong rounded cursor-pointer hover:bg-pp-surface-2">
                  <Camera size={20} className="text-pp-fg-muted" />
                  <span className="text-pp-fg-soft">{t('inspection.uploadPhoto')}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </label>
              </div>
            )}

            {photos.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {photos.map(photo => (
                  <div key={photo.id} className="relative group">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={attachmentUrlOf(photo) ?? undefined}
                      alt={photo.caption || t('inspection.photoAlt')}
                      className="w-full h-32 object-cover rounded"
                    />
                    {!isCompleted && (
                      <button
                        onClick={() => handleDeletePhoto(photo.id)}
                        aria-label={t('inspection.deletePhoto')}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center absolute top-2 end-2 p-1 bg-pp-danger text-pp-primary-fg rounded-full opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    {photo.caption && (
                      <p className="text-xs text-pp-fg-muted mt-1 truncate">{photo.caption}</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 text-pp-fg-muted">
                <Camera size={32} className="mx-auto mb-2 text-pp-fg-muted" />
                <p>{t('inspection.noPhotos')}</p>
              </div>
            )}
          </div>
        )}

        {/* Summary Tab */}
        {activeTab === 'summary' && (
          <div className="space-y-6">
            {/* Progress summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="text-center p-3 bg-pp-surface-2 rounded">
                <div className="text-2xl font-bold text-pp-accent tabular-nums">{answeredItems}/{totalItems}</div>
                <div className="text-sm text-pp-fg-muted">{t('inspection.checklistItems')}</div>
              </div>
              <div className="text-center p-3 bg-pp-surface-2 rounded">
                <div className="text-2xl font-bold text-pp-warning tabular-nums">{damageMarks.length}</div>
                <div className="text-sm text-pp-fg-muted">{t('inspection.damageMarks')}</div>
              </div>
              <div className="text-center p-3 bg-pp-surface-2 rounded">
                <div className="text-2xl font-bold text-pp-success tabular-nums">{photos.length}</div>
                <div className="text-sm text-pp-fg-muted">{t('inspection.photos')}</div>
              </div>
            </div>

            {/* Fuel Level */}
            <div>
              <label className="block text-sm font-medium mb-2 text-pp-fg-soft">{t('inspection.fuelLevel')}</label>
              <FuelGauge
                value={fuelLevel}
                onChange={!isCompleted ? setFuelLevel : undefined}
                readonly={isCompleted}
              />
            </div>

            {/* Odometer */}
            <div>
              <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('inspection.odometerReading')}</label>
              <input
                type="number"
                value={odometerReading}
                onChange={(e) => setOdometerReading(e.target.value)}
                disabled={isCompleted}
                placeholder={t('inspection.odometerPlaceholder')}
                className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring disabled:bg-pp-surface-2"
              />
            </div>

            {/* Notes */}
            <div>
              <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('inspection.notes')}</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={isCompleted}
                placeholder={t('inspection.additionalNotes')}
                rows={3}
                className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring disabled:bg-pp-surface-2"
              />
            </div>

            {/* Customer Signature */}
            <div>
              <label className="block text-sm font-medium mb-2 text-pp-fg-soft">{t('inspection.customerSignature')}</label>
              <SignaturePad
                onSave={handleSignatureSave}
                existingSignature={inspection.customerSignature}
                readonly={isCompleted}
              />
            </div>

            {/* Actions */}
            {!isCompleted && (
              <div className="flex flex-wrap gap-3 pt-4 border-t border-pp-border">
                <button
                  onClick={handleSaveDraft}
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded hover:bg-pp-surface-2 disabled:opacity-50"
                >
                  {saving ? t('inspection.saving') : t('inspection.saveDraft')}
                </button>
                <button
                  onClick={handleComplete}
                  disabled={completing}
                  className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
                >
                  {completing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check size={18} />
                  )}
                  {t('inspection.completeInspection')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Damage Mark Modal */}
      <DamageMarkModal
        isOpen={showDamageModal}
        position={pendingMarkPosition || undefined}
        existingMark={editingMark || undefined}
        onConfirm={handleSaveDamageMark}
        onDelete={editingMark ? handleDeleteDamageMark : undefined}
        onClose={() => {
          setShowDamageModal(false)
          setPendingMarkPosition(null)
          setEditingMark(null)
        }}
        processing={markProcessing}
      />
    </div>
  )
}
