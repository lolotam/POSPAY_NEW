'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { Car, Plus, Edit2, Eye, EyeOff, Loader2, Image as ImageIcon, Upload, Trash2 } from 'lucide-react'
import { bodyTypeDisplayNames } from '@/lib/data/default-vehicle-types'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface VehicleType {
  id: string
  name: string
  bodyType: string
  description: string | null
  wheelCount: number
  isSystemDefault: boolean
  isActive: boolean
  diagramViews: Array<{
    id: string
    viewName: string
    imageUrl: string | null
    imageWidth: number | null
    imageHeight: number | null
  }>
}

export default function VehicleTypesPage() {
  const [vehicleTypes, setVehicleTypes] = useState<VehicleType[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [editingType, setEditingType] = useState<VehicleType | null>(null)
  const [formData, setFormData] = useState({
    name: '',
    bodyType: 'sedan',
    description: '',
    wheelCount: 4,
  })
  const [submitting, setSubmitting] = useState(false)

  // Diagram management state
  const [diagramModalType, setDiagramModalType] = useState<VehicleType | null>(null)
  const [uploadingDiagram, setUploadingDiagram] = useState(false)
  const [deletingDiagram, setDeletingDiagram] = useState(false)

  // Confirm modal states
  const [showDeleteDiagramConfirm, setShowDeleteDiagramConfirm] = useState(false)

  const fetchVehicleTypes = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (showInactive) params.set('includeInactive', 'true')
      const res = await fetch(`/api/vehicle-types?${params}`)
      if (res.ok) {
        const data = await res.json()
        setVehicleTypes(data)
      } else {
        toast.error('Failed to load vehicle types')
      }
    } catch (err) {
      console.error('Error fetching vehicle types:', err)
      toast.error('Failed to load vehicle types')
    } finally {
      setLoading(false)
    }
  }, [showInactive])

  // Real-time updates via WebSocket
  useRealtimeData(fetchVehicleTypes, { entityType: 'vehicle-type', refreshOnMount: false })

  useEffect(() => {
    fetchVehicleTypes()
  }, [fetchVehicleTypes])

  async function handleCreate() {
    if (!formData.name.trim()) {
      toast.error('Name is required')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/vehicle-types', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.ok) {
        toast.success('Vehicle type created')
        setShowCreateModal(false)
        setFormData({ name: '', bodyType: 'sedan', description: '', wheelCount: 4 })
        fetchVehicleTypes()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to create')
      }
    } catch {
      toast.error('Error creating vehicle type')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUpdate() {
    if (!editingType) return
    if (!formData.name.trim()) {
      toast.error('Name is required')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch(`/api/vehicle-types/${editingType.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.ok) {
        toast.success('Vehicle type updated')
        setEditingType(null)
        fetchVehicleTypes()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update')
      }
    } catch {
      toast.error('Error updating vehicle type')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleActive(type: VehicleType) {
    try {
      const res = await fetch(`/api/vehicle-types/${type.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !type.isActive }),
      })

      if (res.ok) {
        toast.success(type.isActive ? 'Vehicle type deactivated' : 'Vehicle type activated')
        fetchVehicleTypes()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update')
      }
    } catch {
      toast.error('Error updating vehicle type')
    }
  }

  function openEditModal(type: VehicleType) {
    setFormData({
      name: type.name,
      bodyType: type.bodyType,
      description: type.description || '',
      wheelCount: type.wheelCount,
    })
    setEditingType(type)
  }

  async function handleDiagramUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!diagramModalType || !e.target.files?.length) return

    const file = e.target.files[0]

    // Validate file type
    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!allowedTypes.includes(file.type)) {
      toast.error('Only PNG, JPG, and WebP images are allowed')
      e.target.value = ''
      return
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      toast.error('File size must be under 5MB')
      e.target.value = ''
      return
    }

    setUploadingDiagram(true)

    try {
      // Get image dimensions
      const img = document.createElement('img')
      const imageUrl = URL.createObjectURL(file)

      await new Promise<void>((resolve) => {
        img.onload = () => resolve()
        img.src = imageUrl
      })

      const formData = new FormData()
      formData.append('file', file)
      formData.append('width', img.naturalWidth.toString())
      formData.append('height', img.naturalHeight.toString())

      URL.revokeObjectURL(imageUrl)

      const res = await fetch(`/api/vehicle-types/${diagramModalType.id}/diagram`, {
        method: 'POST',
        body: formData,
      })

      if (res.ok) {
        toast.success('Diagram uploaded successfully')
        fetchVehicleTypes()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to upload diagram')
      }
    } catch {
      toast.error('Error uploading diagram')
    } finally {
      setUploadingDiagram(false)
      e.target.value = ''
    }
  }

  function handleDeleteDiagram() {
    if (!diagramModalType) return
    setShowDeleteDiagramConfirm(true)
  }

  async function performDeleteDiagram() {
    if (!diagramModalType) return

    setShowDeleteDiagramConfirm(false)
    setDeletingDiagram(true)

    try {
      const res = await fetch(`/api/vehicle-types/${diagramModalType.id}/diagram`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success('Diagram deleted')
        fetchVehicleTypes()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete diagram')
      }
    } catch {
      toast.error('Error deleting diagram')
    } finally {
      setDeletingDiagram(false)
    }
  }

  // Check if a vehicle type has a diagram
  function hasDiagram(type: VehicleType): boolean {
    return type.diagramViews.some(v => v.imageUrl != null)
  }

  // Get the diagram image URL for a vehicle type
  function getDiagramUrl(type: VehicleType): string | null {
    const view = type.diagramViews.find(v => v.imageUrl != null)
    return view?.imageUrl || null
  }

  const systemTypes = vehicleTypes.filter(t => t.isSystemDefault)
  const customTypes = vehicleTypes.filter(t => !t.isSystemDefault)

  return (
    <ListPageLayout
      module="Settings"
      moduleHref="/settings"
      title="Vehicle Type"
      actionContent={
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-sm text-pp-fg-soft">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
              className="rounded border-pp-border-strong accent-pp-accent"
            />
            Show inactive
          </label>
          <Button
            type="button"
            onClick={() => {
              setFormData({ name: '', bodyType: 'sedan', description: '', wheelCount: 4 })
              setShowCreateModal(true)
            }}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            Add Custom Type
          </Button>
        </div>
      }
      onRefresh={fetchVehicleTypes}
    >
      <div className="p-4 overflow-y-auto flex-1">
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
        </div>
      ) : (
        <>
          {systemTypes.length === 0 && customTypes.length === 0 && (
            <div className="bg-pp-warning-soft border border-pp-warning/30 rounded-md p-6 mb-6">
              <p className="text-sm text-pp-warning">
                No vehicle types yet. Add one to get started.
              </p>
            </div>
          )}

          {/* System Default Types */}
          {systemTypes.length > 0 && (
            <div className="mb-8">
              <h2 className="text-lg font-semibold text-pp-fg mb-4">System Default Types</h2>
              <div className="grid gap-3">
                {systemTypes.map((type) => (
                  <div
                    key={type.id}
                    className={`bg-pp-surface border border-pp-border rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 ${
                      !type.isActive ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-3 sm:gap-4 flex-1 min-w-0">
                      <div className="w-12 h-12 shrink-0 bg-pp-surface-2 rounded flex items-center justify-center">
                        <Car size={24} className="text-pp-fg-muted" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-pp-fg">{type.name}</span>
                          <span className="text-xs bg-pp-surface-2 text-pp-fg-soft px-2 py-0.5 rounded">
                            {bodyTypeDisplayNames[type.bodyType] || type.bodyType}
                          </span>
                          <span className="text-xs text-pp-fg-muted">{type.wheelCount} wheels</span>
                          {type.wheelCount >= 3 && (
                            hasDiagram(type) ? (
                              <span className="text-xs bg-pp-success-soft text-pp-success px-2 py-0.5 rounded">
                                Diagram
                              </span>
                            ) : (
                              <span className="text-xs bg-pp-warning-soft text-pp-warning px-2 py-0.5 rounded">
                                No Diagram
                              </span>
                            )
                          )}
                          {type.wheelCount < 3 && (
                            <span className="text-xs bg-pp-surface-2 text-pp-fg-muted px-2 py-0.5 rounded">
                              Checklist Only
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-pp-fg-muted">
                          {type.description || `Default ${type.name.toLowerCase()} type`}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 self-end sm:self-center shrink-0">
                      {/* Diagram button - only for 3+ wheel vehicles */}
                      {type.wheelCount >= 3 && (
                        <button
                          type="button"
                          onClick={() => setDiagramModalType(type)}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-accent hover:bg-pp-accent-soft rounded"
                          title="Manage Diagram"
                          aria-label="Manage Diagram"
                        >
                          <ImageIcon size={18} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleActive(type)}
                        className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 rounded ${
                          type.isActive
                            ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                            : 'text-pp-success hover:bg-pp-success-soft'
                        }`}
                        title={type.isActive ? 'Deactivate' : 'Activate'}
                        aria-label={type.isActive ? 'Deactivate' : 'Activate'}
                      >
                        {type.isActive ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Custom Types */}
          <div>
            <h2 className="text-lg font-semibold text-pp-fg mb-4">Custom Types</h2>
            {customTypes.length === 0 ? (
              <div className="bg-pp-surface-2 border border-dashed border-pp-border-strong rounded-md p-8 text-center">
                <Car size={32} className="mx-auto mb-3 text-pp-fg-muted" />
                <p className="text-pp-fg-muted">No custom vehicle types yet</p>
                <p className="text-sm text-pp-fg-muted mt-1">
                  Create custom types for specialized vehicles
                </p>
              </div>
            ) : (
              <div className="grid gap-3">
                {customTypes.map((type) => (
                  <div
                    key={type.id}
                    className={`bg-pp-surface border border-pp-border rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 ${
                      !type.isActive ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-3 sm:gap-4 flex-1 min-w-0">
                      <div className="w-12 h-12 shrink-0 bg-pp-accent-soft rounded flex items-center justify-center">
                        <Car size={24} className="text-pp-accent" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-pp-fg">{type.name}</span>
                          <span className="text-xs bg-pp-accent-soft text-pp-accent-soft-fg px-2 py-0.5 rounded">
                            Custom
                          </span>
                          <span className="text-xs bg-pp-surface-2 text-pp-fg-soft px-2 py-0.5 rounded">
                            {bodyTypeDisplayNames[type.bodyType] || type.bodyType}
                          </span>
                          <span className="text-xs text-pp-fg-muted">{type.wheelCount} wheels</span>
                          {type.wheelCount >= 3 && (
                            hasDiagram(type) ? (
                              <span className="text-xs bg-pp-success-soft text-pp-success px-2 py-0.5 rounded">
                                Diagram
                              </span>
                            ) : (
                              <span className="text-xs bg-pp-warning-soft text-pp-warning px-2 py-0.5 rounded">
                                No Diagram
                              </span>
                            )
                          )}
                          {type.wheelCount < 3 && (
                            <span className="text-xs bg-pp-surface-2 text-pp-fg-muted px-2 py-0.5 rounded">
                              Checklist Only
                            </span>
                          )}
                        </div>
                        {type.description && (
                          <p className="text-sm text-pp-fg-muted">{type.description}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 self-end sm:self-center shrink-0">
                      {/* Diagram button - only for 3+ wheel vehicles */}
                      {type.wheelCount >= 3 && (
                        <button
                          type="button"
                          onClick={() => setDiagramModalType(type)}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-accent hover:bg-pp-accent-soft rounded"
                          title="Manage Diagram"
                          aria-label="Manage Diagram"
                        >
                          <ImageIcon size={18} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(type)}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
                        title="Edit"
                        aria-label="Edit"
                      >
                        <Edit2 size={18} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(type)}
                        className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 rounded ${
                          type.isActive
                            ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                            : 'text-pp-success hover:bg-pp-success-soft'
                        }`}
                        title={type.isActive ? 'Deactivate' : 'Activate'}
                        aria-label={type.isActive ? 'Deactivate' : 'Activate'}
                      >
                        {type.isActive ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Create/Edit Modal */}
      <Modal
        isOpen={showCreateModal || !!editingType}
        onClose={() => {
          if (submitting) return
          setShowCreateModal(false)
          setEditingType(null)
        }}
        title={editingType ? 'Edit Vehicle Type' : 'Create Vehicle Type'}
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setShowCreateModal(false)
                setEditingType(null)
              }}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 rounded"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={editingType ? handleUpdate : handleCreate}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {editingType ? 'Updating...' : 'Creating...'}
                </span>
              ) : (
                editingType ? 'Update' : 'Create'
              )}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Name</label>
            <Input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder="e.g., Electric Scooter"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Body Type</label>
            <select
              value={formData.bodyType}
              onChange={(e) => setFormData({ ...formData, bodyType: e.target.value })}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
              disabled={!!editingType}
            >
              {Object.entries(bodyTypeDisplayNames).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Wheel Count</label>
            <Input
              type="number"
              value={formData.wheelCount}
              onChange={(e) => setFormData({ ...formData, wheelCount: parseInt(e.target.value) || 4 })}
              className="h-auto min-h-[44px] xl:min-h-0 w-24 px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              min={1}
              max={20}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Description</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
              rows={2}
              placeholder="Optional description"
            />
          </div>
        </div>
      </Modal>

      {/* Diagram Management Modal */}
      <Modal
        isOpen={!!diagramModalType}
        onClose={() => { if (!uploadingDiagram && !deletingDiagram) setDiagramModalType(null) }}
        title={diagramModalType ? `Manage Diagram - ${diagramModalType.name}` : 'Manage Diagram'}
        size="md"
        footer={
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDiagramModalType(null)}
              disabled={uploadingDiagram || deletingDiagram}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 rounded"
            >
              Close
            </Button>
          </div>
        }
      >
        {diagramModalType && (
          hasDiagram(diagramModalType) ? (
            // Show existing diagram
            <div className="space-y-4">
              <div className="border border-pp-border rounded p-4 bg-pp-surface-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={getDiagramUrl(diagramModalType) || ''}
                  alt={`${diagramModalType.name} diagram`}
                  className="max-w-full max-h-[300px] mx-auto object-contain"
                />
              </div>
              <div className="flex flex-col sm:flex-row gap-3">
                <label className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-2 px-4 py-2 border border-pp-accent text-pp-accent rounded cursor-pointer hover:bg-pp-accent-soft">
                  <Upload size={18} />
                  Replace Image
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/jpg,image/webp"
                    onChange={handleDiagramUpload}
                    disabled={uploadingDiagram}
                    className="hidden"
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDeleteDiagram}
                  disabled={deletingDiagram}
                  className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 text-pp-danger border-pp-danger bg-pp-surface rounded hover:bg-pp-danger-soft shadow-none dark:bg-pp-surface dark:text-pp-danger dark:border-pp-danger dark:hover:bg-pp-danger-soft disabled:opacity-50"
                >
                  {deletingDiagram ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Trash2 size={18} />
                  )}
                  Delete
                </Button>
              </div>
            </div>
          ) : (
            // Upload prompt
            <div className="space-y-4">
              <div className="border-2 border-dashed border-pp-border-strong rounded p-8 text-center bg-pp-surface-2">
                <ImageIcon size={48} className="mx-auto mb-4 text-pp-fg-muted" />
                <p className="text-pp-fg-soft mb-2">
                  No diagram uploaded yet
                </p>
                <p className="text-sm text-pp-fg-muted mb-4">
                  Upload a top-view diagram image for damage marking during inspections.
                  <br />
                  Recommended: PNG or JPG, max 5MB
                </p>
                <label className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded cursor-pointer hover:bg-pp-primary-hover">
                  {uploadingDiagram ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload size={18} />
                  )}
                  Upload Image
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/jpg,image/webp"
                    onChange={handleDiagramUpload}
                    disabled={uploadingDiagram}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )
        )}
      </Modal>

      <ConfirmModal
        isOpen={showDeleteDiagramConfirm}
        onClose={() => setShowDeleteDiagramConfirm(false)}
        onConfirm={performDeleteDiagram}
        title="Delete Diagram"
        message="Are you sure you want to delete the diagram for this vehicle type?"
        confirmText="Delete"
        variant="danger"
      />
      </div>
    </ListPageLayout>
  )
}
