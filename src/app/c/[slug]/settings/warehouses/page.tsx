'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useTerminology } from '@/hooks'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { Warehouse, Plus, Edit2, Eye, EyeOff, Loader2, MapPin, Users, Package, Star } from 'lucide-react'
import Link from 'next/link'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface WarehouseData {
  id: string
  name: string
  code: string
  address: string | null
  phone: string | null
  email: string | null
  isDefault: boolean
  isActive: boolean
  createdAt: string
  updatedAt: string
  _summary?: {
    stockItems: number
    assignedUsers: number
  }
}

export default function WarehousesPage() {
  const t = useTerminology()
  const { tenantSlug } = useCompany()
  const [warehouses, setWarehouses] = useState<WarehouseData[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [editingWarehouse, setEditingWarehouse] = useState<WarehouseData | null>(null)
  const [formData, setFormData] = useState({
    name: '',
    code: '',
    address: '',
    phone: '',
    email: '',
    isDefault: false,
  })
  const [submitting, setSubmitting] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

  const fetchWarehouses = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      params.set('all', 'true')
      if (!showInactive) params.set('activeOnly', 'true')
      const res = await fetch(`/api/warehouses?${params}`)
      if (res.ok) {
        const data = await res.json()
        setWarehouses(data)
      } else {
        toast.error('Failed to load warehouses')
      }
    } catch (err) {
      console.error('Error fetching warehouses:', err)
      toast.error('Failed to load warehouses')
    } finally {
      setLoading(false)
    }
  }, [showInactive])

  useRealtimeData(fetchWarehouses, { entityType: 'warehouse', refreshOnMount: false })

  useEffect(() => {
    fetchWarehouses()
  }, [fetchWarehouses])

  function openCreateModal() {
    setFormData({
      name: '',
      code: '',
      address: '',
      phone: '',
      email: '',
      isDefault: false,
    })
    setEditingWarehouse(null)
    setShowModal(true)
  }

  function openEditModal(warehouse: WarehouseData) {
    setFormData({
      name: warehouse.name,
      code: warehouse.code,
      address: warehouse.address || '',
      phone: warehouse.phone || '',
      email: warehouse.email || '',
      isDefault: warehouse.isDefault,
    })
    setEditingWarehouse(warehouse)
    setShowModal(true)
  }

  async function handleSubmit() {
    if (!formData.name.trim()) {
      toast.error('Name is required')
      return
    }

    if (!formData.code.trim()) {
      toast.error('Code is required')
      return
    }

    setSubmitting(true)
    try {
      const url = editingWarehouse
        ? `/api/warehouses/${editingWarehouse.id}`
        : '/api/warehouses'

      const res = await fetch(url, {
        method: editingWarehouse ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          expectedUpdatedAt: editingWarehouse?.updatedAt,
        }),
      })

      if (res.ok) {
        toast.success(editingWarehouse ? 'Warehouse updated' : 'Warehouse created')
        setShowModal(false)
        fetchWarehouses()
      } else {
        const data = await res.json()
        if (data.code === 'CONFLICT') {
          toast.error('Warehouse was modified by another user. Please refresh.')
        } else {
          toast.error(data.error || 'Failed to save warehouse')
        }
      }
    } catch {
      toast.error('Error saving warehouse')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleActive(warehouse: WarehouseData) {
    try {
      const res = await fetch(`/api/warehouses/${warehouse.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isActive: !warehouse.isActive,
          name: warehouse.name,
          code: warehouse.code,
        }),
      })

      if (res.ok) {
        toast.success(warehouse.isActive ? 'Warehouse deactivated' : 'Warehouse activated')
        fetchWarehouses()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update warehouse')
      }
    } catch {
      toast.error('Error updating warehouse')
    }
  }

  async function handleDelete() {
    if (!deletingId) return

    setShowDeleteConfirm(false)
    try {
      const res = await fetch(`/api/warehouses/${deletingId}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success('Warehouse deleted')
        fetchWarehouses()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete warehouse')
      }
    } catch {
      toast.error('Error deleting warehouse')
    } finally {
      setDeletingId(null)
    }
  }

  const warehouseToDelete = warehouses.find(w => w.id === deletingId)

  return (
    <ListPageLayout
      module={t.stockModule}
      moduleHref="/stock"
      title="Warehouse"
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
            onClick={openCreateModal}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            Add Warehouse
          </Button>
        </div>
      }
      onRefresh={fetchWarehouses}
    >
      <div className="p-4 overflow-y-auto flex-1">
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
        </div>
      ) : warehouses.length === 0 ? (
        <div className="bg-pp-surface-2 border border-dashed border-pp-border-strong rounded-md p-8 text-center">
          <Warehouse size={32} className="mx-auto mb-3 text-pp-fg-muted" />
          <p className="text-pp-fg-muted">No warehouses yet</p>
          <p className="text-sm text-pp-fg-muted mt-1">
            Create your first warehouse to manage inventory
          </p>
          <Button
            type="button"
            onClick={openCreateModal}
            className="mt-4 h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            Create Warehouse
          </Button>
        </div>
      ) : (
        <div className="grid gap-3">
          {warehouses.map((warehouse) => (
            <div
              key={warehouse.id}
              className={`bg-pp-surface border border-pp-border rounded-md p-4 ${
                !warehouse.isActive ? 'opacity-50' : ''
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
                <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
                  <div className={`w-12 h-12 shrink-0 rounded flex items-center justify-center ${
                    warehouse.isDefault ? 'bg-pp-accent-soft' : 'bg-pp-surface-2'
                  }`}>
                    <Warehouse size={24} className={warehouse.isDefault ? 'text-pp-accent' : 'text-pp-fg-muted'} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-pp-fg">{warehouse.name}</span>
                      <span className="text-xs bg-pp-surface-2 text-pp-fg-soft px-2 py-0.5 rounded font-mono">
                        <bdi dir="ltr">{warehouse.code}</bdi>
                      </span>
                      {warehouse.isDefault && (
                        <span className="flex items-center gap-1 text-xs bg-pp-accent-soft text-pp-accent-soft-fg px-2 py-0.5 rounded">
                          <Star size={12} />
                          Default
                        </span>
                      )}
                      {!warehouse.isActive && (
                        <span className="text-xs bg-pp-danger-soft text-pp-danger px-2 py-0.5 rounded">
                          Inactive
                        </span>
                      )}
                    </div>
                    {warehouse.address && (
                      <div className="flex items-center gap-1 text-sm text-pp-fg-muted mt-1">
                        <MapPin size={14} className="shrink-0" />
                        <span className="truncate">{warehouse.address}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-4 mt-2 text-xs text-pp-fg-muted">
                      {warehouse._summary && (
                        <>
                          <span className="flex items-center gap-1">
                            <Package size={12} />
                            {warehouse._summary.stockItems} items
                          </span>
                          <span className="flex items-center gap-1">
                            <Users size={12} />
                            {warehouse._summary.assignedUsers} users
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 self-end sm:self-start shrink-0">
                  <Link
                    href={`/c/${tenantSlug}/settings/warehouses/${warehouse.id}/stock`}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-accent hover:bg-pp-accent-soft rounded"
                    title="Manage Stock"
                    aria-label="Manage Stock"
                  >
                    <Package size={18} />
                  </Link>
                  <button
                    type="button"
                    onClick={() => openEditModal(warehouse)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
                    title="Edit"
                    aria-label="Edit"
                  >
                    <Edit2 size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(warehouse)}
                    className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 rounded ${
                      warehouse.isActive
                        ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                        : 'text-pp-success hover:bg-pp-success-soft'
                    }`}
                    title={warehouse.isActive ? 'Deactivate' : 'Activate'}
                    aria-label={warehouse.isActive ? 'Deactivate' : 'Activate'}
                  >
                    {warehouse.isActive ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create/Edit Modal */}
      <Modal
        isOpen={showModal}
        onClose={() => { if (!submitting) setShowModal(false) }}
        title={editingWarehouse ? 'Edit Warehouse' : 'Create Warehouse'}
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowModal(false)}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {editingWarehouse ? 'Updating...' : 'Creating...'}
                </span>
              ) : (
                editingWarehouse ? 'Update' : 'Create'
              )}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Name *</label>
            <Input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder="e.g., Main Warehouse"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Code *</label>
            <Input
              type="text"
              value={formData.code}
              onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent font-mono"
              placeholder="e.g., MAIN"
              maxLength={20}
            />
            <p className="text-xs text-pp-fg-muted mt-1">Short code for quick reference</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Address</label>
            <textarea
              value={formData.address}
              onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
              rows={2}
              placeholder="Optional address"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Phone</label>
              <Input
                type="text"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder="Optional"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Email</label>
              <Input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder="Optional"
              />
            </div>
          </div>
          <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-pp-fg">
            <input
              type="checkbox"
              checked={formData.isDefault}
              onChange={(e) => setFormData({ ...formData, isDefault: e.target.checked })}
              className="rounded border-pp-border-strong accent-pp-accent"
            />
            <span className="text-sm">Set as default warehouse</span>
          </label>
        </div>
      </Modal>

      <ConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => {
          setShowDeleteConfirm(false)
          setDeletingId(null)
        }}
        onConfirm={handleDelete}
        title="Delete Warehouse"
        message={`Are you sure you want to delete "${warehouseToDelete?.name}"? This action cannot be undone.`}
        confirmText="Delete"
        variant="danger"
      />
      </div>
    </ListPageLayout>
  )
}
