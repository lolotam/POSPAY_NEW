'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { Modal } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'
import { Warehouse, Check, Loader2 } from 'lucide-react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import type { UserRole } from '@/lib/auth/roles'

interface WarehouseData {
  id: string
  name: string
  code: string
  isDefault: boolean
}

interface User {
  id: string
  email: string
  fullName: string
  role: UserRole
  isActive: boolean
  lastLoginAt: string | null
  createdAt: string
  updatedAt: string
  warehouses?: { warehouseId: string; warehouse: WarehouseData }[]
}

interface StaffFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: () => void
  editUser?: User | null
  currentUserId?: string
}

const initialFormData = {
  fullName: '',
  email: '',
  password: '',
  role: 'cashier' as UserRole,
}

export function StaffFormModal({ isOpen, onClose, onSaved, editUser, currentUserId }: StaffFormModalProps) {
  const t = useTranslations('staff')
  const company = useCompanyOptional()
  const businessType = company?.businessType
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState(initialFormData)
  const [warehouses, setWarehouses] = useState<WarehouseData[]>([])
  const [selectedWarehouseIds, setSelectedWarehouseIds] = useState<string[]>([])
  const [loadingWarehouses, setLoadingWarehouses] = useState(false)

  const fetchWarehouses = useCallback(async () => {
    try {
      const res = await fetch('/api/warehouses?all=true&activeOnly=true')
      if (res.ok) {
        const data = await res.json()
        setWarehouses(data)
        return data
      }
    } catch (err) {
      console.error('Error fetching warehouses:', err)
    }
    return []
  }, [])

  useEffect(() => {
    if (isOpen) {
      fetchWarehouses().then((warehousesList) => {
        if (editUser) {
          setFormData({
            fullName: editUser.fullName,
            email: editUser.email,
            password: '',
            role: editUser.role,
          })
          // Load user's warehouse assignments
          setLoadingWarehouses(true)
          fetch(`/api/users/${editUser.id}/warehouses`)
            .then(res => res.ok ? res.json() : Promise.reject())
            .then(data => {
              setSelectedWarehouseIds(data.map((uw: { warehouseId: string }) => uw.warehouseId))
            })
            .catch(() => {
              setSelectedWarehouseIds(editUser.warehouses?.map(uw => uw.warehouseId) || [])
            })
            .finally(() => setLoadingWarehouses(false))
        } else {
          setFormData(initialFormData)
          // Default to all warehouses for new users
          setSelectedWarehouseIds(warehousesList.map((w: WarehouseData) => w.id))
        }
      })
      setError('')
    }
  }, [isOpen, editUser, fetchWarehouses])

  function handleClose() {
    setFormData(initialFormData)
    setSelectedWarehouseIds([])
    setError('')
    onClose()
  }

  function toggleWarehouse(warehouseId: string) {
    setSelectedWarehouseIds(prev =>
      prev.includes(warehouseId)
        ? prev.filter(id => id !== warehouseId)
        : [...prev, warehouseId]
    )
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.fullName.trim()) {
      setError(t('staffFormModal.nameRequired'))
      return
    }
    if (!formData.email.trim()) {
      setError(t('staffFormModal.emailRequired'))
      return
    }
    if (!editUser && !formData.password) {
      setError(t('staffFormModal.passwordRequired'))
      return
    }
    if (formData.password && formData.password.length < 8) {
      setError(t('staffFormModal.passwordTooShort'))
      return
    }

    setSaving(true)
    setError('')

    try {
      if (editUser) {
        const updateData: Record<string, unknown> = {
          fullName: formData.fullName,
          email: formData.email,
          role: formData.role,
          expectedUpdatedAt: editUser.updatedAt,
        }
        if (formData.password) {
          updateData.password = formData.password
        }

        const res = await fetch(`/api/users/${editUser.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updateData),
        })

        if (res.status === 409) {
          setError(t('staffFormModal.conflict'))
          return
        }

        if (res.ok) {
          // Update warehouse assignments
          await fetch(`/api/users/${editUser.id}/warehouses`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ warehouseIds: selectedWarehouseIds }),
          })

          toast.success(t('staffFormModal.updated'))
          onSaved()
          handleClose()
        } else {
          const data = await res.json()
          setError(data.error || t('staffFormModal.updateFailed'))
        }
      } else {
        const res = await fetch('/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...formData,
            warehouseIds: selectedWarehouseIds,
          }),
        })

        if (res.ok) {
          toast.success(t('staffFormModal.created'))
          onSaved()
          handleClose()
        } else {
          const data = await res.json()
          setError(data.error || t('staffFormModal.createFailed'))
        }
      }
    } catch {
      setError(t('staffFormModal.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const isOwnAccount = editUser?.id === currentUserId

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editUser ? t('staffFormModal.editTitle') : t('staffFormModal.addTitle')}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">{t('staffFormModal.fullName')}</label>
            <input
              type="text"
              value={formData.fullName}
              onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
              className="w-full px-3 py-2 border border-pp-border-strong rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">{t('staffFormModal.email')}</label>
            <input
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              className="w-full px-3 py-2 border border-pp-border-strong rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              {t('staffFormModal.password')} {editUser ? t('staffFormModal.passwordEditHint') : '*'}
            </label>
            <input
              type="password"
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              className="w-full px-3 py-2 border border-pp-border-strong rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              minLength={8}
              required={!editUser}
              placeholder={editUser ? t('staffFormModal.passwordPlaceholder') : ''}
            />
            <p className="text-xs text-pp-fg-muted mt-1">{t('staffFormModal.passwordMinimum')}</p>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">{t('staffFormModal.role')}</label>
            <select
              value={formData.role}
              onChange={(e) => setFormData({ ...formData, role: e.target.value as typeof formData.role })}
              className="w-full px-3 py-2 border border-pp-border-strong rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              disabled={isOwnAccount}
            >
              <option value="owner">{t('staffFormModal.owner')}</option>
              <option value="manager">{t('staffFormModal.manager')}</option>
              <option value="cashier">{t('staffFormModal.cashier')}</option>
              {businessType === 'auto_service' && <option value="technician">{t('staffFormModal.technician')}</option>}
              {businessType === 'restaurant' && <option value="chef">{t('staffFormModal.chef')}</option>}
              {businessType === 'restaurant' && <option value="waiter">{t('staffFormModal.waiter')}</option>}
              {!businessType && <option value="technician">{t('staffFormModal.technician')}</option>}
              <option value="system_manager">{t('staffFormModal.systemManager')}</option>
              <option value="accounts_manager">{t('staffFormModal.accountsManager')}</option>
              <option value="sales_manager">{t('staffFormModal.salesManager')}</option>
              <option value="purchase_manager">{t('staffFormModal.purchaseManager')}</option>
              <option value="hr_manager">{t('staffFormModal.hrManager')}</option>
              <option value="stock_manager">{t('staffFormModal.stockManager')}</option>
              <option value="pos_user">{t('staffFormModal.posUser')}</option>
              <option value="report_user">{t('staffFormModal.reportUser')}</option>
              <option value="dealer_sales">{t('staffFormModal.dealerSales')}</option>
            </select>
            {isOwnAccount && (
              <p className="text-xs text-pp-warning mt-1">{t('staffFormModal.ownRole')}</p>
            )}
          </div>
        </div>

        {/* Warehouse Assignments */}
        {warehouses.length > 0 && (
          <div>
            <label className="block text-sm font-medium mb-1">
              <Warehouse size={14} className="inline me-1" />
              {t('staffFormModal.warehouseAccess')}
            </label>
            {formData.role === 'owner' ? (
              <div className="bg-pp-accent-soft border border-pp-accent rounded p-3">
                <div className="flex items-center gap-2 text-pp-accent-soft-fg">
                  <Check size={16} />
                  <span className="font-medium">{t('staffFormModal.fullAccess')}</span>
                </div>
                <p className="text-xs text-pp-accent-soft-fg mt-1">
                  {t('staffFormModal.ownerAccess')}
                </p>
              </div>
            ) : loadingWarehouses ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 size={20} className="animate-spin text-pp-fg-muted" />
              </div>
            ) : (
              <>
                <div className="border border-pp-border rounded divide-y divide-pp-border max-h-48 overflow-y-auto">
                  {warehouses.map((warehouse) => (
                    <label
                      key={warehouse.id}
                      className="flex items-center gap-3 px-3 py-2 hover:bg-pp-surface-2 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedWarehouseIds.includes(warehouse.id)}
                        onChange={() => toggleWarehouse(warehouse.id)}
                        className="rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                      />
                      <Warehouse size={16} className="text-pp-fg-muted" />
                      <span className="flex-1">{warehouse.name}</span>
                      <span className="text-xs text-pp-fg-muted">{warehouse.code}</span>
                      {warehouse.isDefault && (
                        <span className="text-xs bg-pp-info-soft text-pp-info px-1.5 py-0.5 rounded">
                          {t('staffFormModal.defaultWarehouse')}
                        </span>
                      )}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-pp-fg-muted mt-1">
                  {t('staffFormModal.selectWarehouses')}
                </p>
              </>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-4 border-t border-pp-border">
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 border border-pp-border rounded hover:bg-pp-surface-2"
          >
            {t('staffFormModal.cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
          >
            {saving && <Loader2 size={16} className="animate-spin" />}
            {editUser ? t('staffFormModal.update') : t('staffFormModal.create')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
