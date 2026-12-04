'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useTerminology } from '@/hooks'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import {
  Store,
  Plus,
  Edit2,
  Eye,
  EyeOff,
  Loader2,
  Users,
  Star,
  CreditCard,
  Warehouse,
} from 'lucide-react'
import { POSProfileFormModal } from '@/components/modals/POSProfileFormModal'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface PaymentMethod {
  id: string
  paymentMethod: string
  isDefault: boolean
  allowInReturns: boolean
  sortOrder: number
}

interface ProfileUser {
  id: string
  userId: string
  isDefault: boolean
  user: {
    id: string
    fullName: string
    email: string
  }
}

interface POSProfile {
  id: string
  name: string
  code: string | null
  isDefault: boolean
  warehouseId: string | null
  defaultCustomerId: string | null
  applyDiscountOn: string
  allowRateChange: boolean
  allowDiscountChange: boolean
  maxDiscountPercent: string
  allowNegativeStock: boolean
  validateStockOnSave: boolean
  hideUnavailableItems: boolean
  autoAddItemToCart: boolean
  printReceiptOnComplete: boolean
  skipPrintPreview: boolean
  receiptPrintFormat: string
  showLogoOnReceipt: boolean
  receiptHeader: string | null
  receiptFooter: string | null
  defaultPaymentMethod: string
  allowCreditSale: boolean
  costCenterId: string | null
  status: string
  createdAt: string
  updatedAt: string
  warehouse?: {
    id: string
    name: string
  } | null
  paymentMethods: PaymentMethod[]
  users: ProfileUser[]
}

export default function POSProfilesPage() {
  const t = useTerminology()
  const [profiles, setProfiles] = useState<POSProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [editingProfile, setEditingProfile] = useState<POSProfile | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

  const fetchProfiles = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      params.set('all', 'true')
      if (!showInactive) params.set('activeOnly', 'true')
      const res = await fetch(`/api/pos-profiles?${params}`)
      if (res.ok) {
        const data = await res.json()
        // API returns array when all=true and user has profiles,
        // but returns { profiles: [...] } when user has no profile assignments
        setProfiles(Array.isArray(data) ? data : (data?.profiles || []))
      } else {
        toast.error('Failed to load POS profiles')
      }
    } catch (err) {
      console.error('Error fetching profiles:', err)
      toast.error('Failed to load POS profiles')
    } finally {
      setLoading(false)
    }
  }, [showInactive])

  useRealtimeData(fetchProfiles, { entityType: 'pos-profile', refreshOnMount: false })

  useEffect(() => {
    fetchProfiles()
  }, [fetchProfiles])

  function handleEdit(profile: POSProfile) {
    setEditingProfile(profile)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingProfile(null)
  }

  async function handleToggleActive(profile: POSProfile) {
    try {
      const newStatus = profile.status === 'active' ? 'inactive' : 'active'
      const res = await fetch(`/api/pos-profiles/${profile.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
        }),
      })

      if (res.ok) {
        toast.success(profile.status === 'active' ? 'Profile deactivated' : 'Profile activated')
        fetchProfiles()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update profile')
      }
    } catch {
      toast.error('Error updating profile')
    }
  }

  async function handleDelete() {
    if (!deletingId) return

    setShowDeleteConfirm(false)
    try {
      const res = await fetch(`/api/pos-profiles/${deletingId}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success('Profile deleted')
        fetchProfiles()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete profile')
      }
    } catch {
      toast.error('Error deleting profile')
    } finally {
      setDeletingId(null)
    }
  }

  const profileToDelete = profiles.find(p => p.id === deletingId)

  return (
    <ListPageLayout
      module={t.sellingModule}
      moduleHref="/selling"
      title="POS Profile"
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
            onClick={() => setShowModal(true)}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            Add Profile
          </Button>
        </div>
      }
      onRefresh={fetchProfiles}
    >
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
        </div>
      ) : profiles.length === 0 ? (
        <div className="bg-pp-surface-2 border border-pp-border-strong border-dashed rounded-md p-8 text-center">
          <Store size={32} className="mx-auto mb-3 text-pp-fg-muted" />
          <p className="text-pp-fg-muted">No POS profiles yet</p>
          <p className="text-sm text-pp-fg-muted mt-1">
            Create your first POS profile to configure point of sale settings
          </p>
          <Button
            type="button"
            onClick={() => setShowModal(true)}
            className="mt-4 h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            Create Profile
          </Button>
        </div>
      ) : (
        <div className="grid gap-3 p-4">
          {profiles.map((profile) => (
            <div
              key={profile.id}
              className={`bg-pp-surface border border-pp-border rounded-md p-4 ${
                profile.status !== 'active' ? 'opacity-50' : ''
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
                <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
                  <div className={`w-12 h-12 shrink-0 rounded flex items-center justify-center ${
                    profile.isDefault ? 'bg-pp-accent-soft' : 'bg-pp-surface-2'
                  }`}>
                    <Store size={24} className={profile.isDefault ? 'text-pp-accent' : 'text-pp-fg-muted'} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-pp-fg">{profile.name}</span>
                      {profile.code && (
                        <span className="text-xs bg-pp-surface-2 px-2 py-0.5 rounded font-mono text-pp-fg-soft">
                          <bdi dir="ltr">{profile.code}</bdi>
                        </span>
                      )}
                      {profile.isDefault && (
                        <span className="flex items-center gap-1 text-xs bg-pp-accent-soft text-pp-accent-soft-fg px-2 py-0.5 rounded">
                          <Star size={12} />
                          Default
                        </span>
                      )}
                      {profile.status !== 'active' && (
                        <span className="text-xs bg-pp-danger-soft text-pp-danger px-2 py-0.5 rounded">
                          Inactive
                        </span>
                      )}
                    </div>
                    {profile.warehouse && (
                      <div className="flex items-center gap-1 text-sm text-pp-fg-muted mt-1">
                        <Warehouse size={14} className="shrink-0" />
                        <span className="truncate">{profile.warehouse.name}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-4 mt-2 text-xs text-pp-fg-muted">
                      <span className="flex items-center gap-1">
                        <Users size={12} />
                        {profile.users?.length || 0} users
                      </span>
                      <span className="flex items-center gap-1">
                        <CreditCard size={12} />
                        {profile.paymentMethods?.length || 0} payment methods
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 self-end sm:self-start shrink-0">
                  <button
                    type="button"
                    onClick={() => handleEdit(profile)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
                    title="Edit"
                    aria-label="Edit"
                  >
                    <Edit2 size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(profile)}
                    className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 rounded ${
                      profile.status === 'active'
                        ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                        : 'text-pp-success hover:bg-pp-success-soft'
                    }`}
                    title={profile.status === 'active' ? 'Deactivate' : 'Activate'}
                    aria-label={profile.status === 'active' ? 'Deactivate' : 'Activate'}
                  >
                    {profile.status === 'active' ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* POS Profile Form Modal */}
      <POSProfileFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSaved={() => {
          fetchProfiles()
          handleCloseModal()
        }}
        editProfile={editingProfile}
      />

      <ConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => {
          setShowDeleteConfirm(false)
          setDeletingId(null)
        }}
        onConfirm={handleDelete}
        title="Delete POS Profile"
        message={`Are you sure you want to delete "${profileToDelete?.name}"? This action cannot be undone.`}
        confirmText="Delete"
        variant="danger"
      />
    </ListPageLayout>
  )
}
