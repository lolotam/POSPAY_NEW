'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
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
  Check,
} from 'lucide-react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useTerminology } from '@/hooks'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { POSProfileFormModal } from '@/components/modals/POSProfileFormModal'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { cn } from '@/lib/utils'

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

/**
 * The sentence of a failed request. The routes of this screen keep their
 * legacy bodies, so the adapter reads the outcome of the body and the page
 * never shows the English sentence of the server.
 */
function useApiError() {
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const messageFor = useCallback(
    (body: unknown, status: number): string => {
      const descriptor = resolveErrorDescriptor(body)
      return descriptor ? describe(descriptor) : describeStatus(status)
    },
    [describe, describeStatus],
  )

  return { messageFor, describeNetwork }
}

export default function POSProfilesPage() {
  const formatting = useFormatting()
  const t = useTranslations('settings')
  const terminology = useTerminology()
  const { messageFor, describeNetwork } = useApiError()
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
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch (err) {
      console.error('Error fetching profiles:', err)
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [showInactive, messageFor, describeNetwork])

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
        toast.success(
          profile.status === 'active'
            ? t('posProfiles.toasts.deactivated')
            : t('posProfiles.toasts.activated'),
        )
        fetchProfiles()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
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
        toast.success(t('posProfiles.toasts.deleted'))
        fetchProfiles()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setDeletingId(null)
    }
  }

  const profileToDelete = profiles.find(p => p.id === deletingId)

  return (
    <ListPageLayout
      module={terminology.sellingModule}
      moduleHref="/selling"
      title={t('posProfiles.title')}
      actionContent={
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-sm text-pp-fg-soft">
            <Checkbox
              checked={showInactive}
              onCheckedChange={(checked) => setShowInactive(checked === true)}
              className={hierarchyStyles.checkbox}
            >
              <CheckboxIndicator>
                <Check className="size-3.5" aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            {t('common.showInactive')}
          </label>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => setShowModal(true)}
            className={hierarchyStyles.primaryButton}
          >
            <Plus size={16} aria-hidden="true" />
            {t('posProfiles.add')}
          </Button>
        </div>
      }
      onRefresh={fetchProfiles}
    >
      {loading ? (
        <div
          className="flex items-center justify-center py-12"
          role="status"
          aria-label={t('posProfiles.loading')}
        >
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" aria-hidden="true" />
        </div>
      ) : profiles.length === 0 ? (
        <div className="bg-pp-surface-2 border border-pp-border-strong border-dashed rounded-md p-8 text-center">
          <Store size={32} className="mx-auto mb-3 text-pp-fg-muted" aria-hidden="true" />
          <p className="text-pp-fg-muted">{t('posProfiles.emptyTitle')}</p>
          <p className="text-sm text-pp-fg-muted mt-1">
            {t('posProfiles.emptyDescription')}
          </p>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => setShowModal(true)}
            className={cn(hierarchyStyles.primaryButton, 'mt-4')}
          >
            {t('posProfiles.create')}
          </Button>
        </div>
      ) : (
        <div className="grid gap-3 p-4">
          {profiles.map((profile) => {
            const userCount = profile.users?.length || 0
            const paymentMethodCount = profile.paymentMethods?.length || 0

            return (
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
                    <Store size={24} className={profile.isDefault ? 'text-pp-accent' : 'text-pp-fg-muted'} aria-hidden="true" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-pp-fg">{profile.name === 'Default POS' && profile.code === 'DEFAULT' ? t('posProfiles.defaultProfileName') : profile.name}</span>
                      {profile.code && (
                        <span className="text-xs bg-pp-surface-2 px-2 py-0.5 rounded font-mono text-pp-fg-soft">
                          <bdi dir="ltr">{profile.code}</bdi>
                        </span>
                      )}
                      {profile.isDefault && (
                        <span className="flex items-center gap-1 text-xs bg-pp-accent-soft text-pp-accent-soft-fg px-2 py-0.5 rounded">
                          <Star size={12} aria-hidden="true" />
                          {t('common.default')}
                        </span>
                      )}
                      {profile.status !== 'active' && (
                        <span className="text-xs bg-pp-danger-soft text-pp-danger px-2 py-0.5 rounded">
                          {t('common.inactive')}
                        </span>
                      )}
                    </div>
                    {profile.warehouse && (
                      <div className="flex items-center gap-1 text-sm text-pp-fg-muted mt-1">
                        <Warehouse size={14} className="shrink-0" aria-hidden="true" />
                        <span className="truncate">{profile.warehouse.name}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-4 mt-2 text-xs text-pp-fg-muted">
                      <span className="flex items-center gap-1">
                        <Users size={12} aria-hidden="true" />
                        {t('posProfiles.usersCount', {
                          count: userCount,
                          countText: formatting.formatCount(userCount),
                        })}
                      </span>
                      <span className="flex items-center gap-1">
                        <CreditCard size={12} aria-hidden="true" />
                        {t('posProfiles.paymentMethodsCount', {
                          count: paymentMethodCount,
                          countText: formatting.formatCount(paymentMethodCount),
                        })}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 self-end sm:self-start shrink-0">
                  <button
                    type="button"
                    onClick={() => handleEdit(profile)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
                    title={t('posProfiles.actions.edit')}
                    aria-label={t('posProfiles.actions.edit')}
                  >
                    <Edit2 size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(profile)}
                    className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 rounded ${
                      profile.status === 'active'
                        ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                        : 'text-pp-success hover:bg-pp-success-soft'
                    }`}
                    title={profile.status === 'active' ? t('posProfiles.actions.deactivate') : t('posProfiles.actions.activate')}
                    aria-label={profile.status === 'active' ? t('posProfiles.actions.deactivate') : t('posProfiles.actions.activate')}
                  >
                    {profile.status === 'active' ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </div>
            )
          })}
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
        title={t('posProfiles.confirmDelete.title')}
        message={t('posProfiles.confirmDelete.message', {
          name: profileToDelete?.name ?? '',
        })}
        confirmText={t('posProfiles.confirmDelete.confirm')}
        variant="danger"
      />
    </ListPageLayout>
  )
}
