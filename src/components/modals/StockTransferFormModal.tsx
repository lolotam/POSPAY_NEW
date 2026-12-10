'use client'

import { useState, useEffect } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { WarehouseSelector } from '@/components/ui/warehouse-selector'
import { toast } from '@/components/ui/toast'
import { ArrowRightLeft, Warehouse, AlertTriangle, ArrowRight } from 'lucide-react'

// Full transfer type for edit mode
interface StockTransfer {
  id: string
  transferNo: string
  status: string
  fromWarehouseId: string
  toWarehouseId: string
  notes: string | null
  updatedAt: string | null
}

interface StockTransferFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved?: (transfer: { id: string; transferNo: string }) => void
  editTransfer?: StockTransfer | null  // null/undefined = create mode, object = edit mode
}

export function StockTransferFormModal({
  isOpen,
  onClose,
  onSaved,
  editTransfer,
}: StockTransferFormModalProps) {
  const router = useRouter()
  const params = useParams()
  const slug = params?.slug as string
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState({
    fromWarehouseId: null as string | null,
    toWarehouseId: null as string | null,
    notes: '',
  })

  // Edit mode detection
  const isEditMode = !!editTransfer
  const isViewOnly = isEditMode && editTransfer?.status !== 'draft'
  const [transferUpdatedAt, setTransferUpdatedAt] = useState<string | null>(null)

  // Reset form when modal opens or populate from editTransfer
  useEffect(() => {
    if (isOpen) {
      if (editTransfer) {
        // Edit mode - populate from existing transfer
        setFormData({
          fromWarehouseId: editTransfer.fromWarehouseId,
          toWarehouseId: editTransfer.toWarehouseId,
          notes: editTransfer.notes || '',
        })
        setTransferUpdatedAt(editTransfer.updatedAt)
      } else {
        // Create mode - reset form
        setFormData({
          fromWarehouseId: null,
          toWarehouseId: null,
          notes: '',
        })
        setTransferUpdatedAt(null)
      }
      setError('')
    }
  }, [isOpen, editTransfer])

  // Check if warehouses are the same
  const sameWarehouse = formData.fromWarehouseId && formData.toWarehouseId && formData.fromWarehouseId === formData.toWarehouseId

  async function handleSubmit(requestApproval: boolean = false) {
    // Validate
    if (!formData.fromWarehouseId) {
      setError('Please select a source warehouse')
      return
    }
    if (!formData.toWarehouseId) {
      setError('Please select a destination warehouse')
      return
    }
    if (formData.fromWarehouseId === formData.toWarehouseId) {
      setError('Source and destination warehouses must be different')
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = isEditMode ? `/api/stock-transfers/${editTransfer!.id}` : '/api/stock-transfers'
      const method = isEditMode ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromWarehouseId: formData.fromWarehouseId,
          toWarehouseId: formData.toWarehouseId,
          notes: formData.notes.trim() || null,
          ...(isEditMode ? {} : { items: [] }), // Items only for create mode
          ...(isEditMode && transferUpdatedAt ? { expectedUpdatedAt: transferUpdatedAt } : {}),
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        if (res.status === 409 && data.code === 'CONFLICT') {
          setError('This transfer was modified by another user. Please close and reopen.')
        } else {
          setError(data.error || `Failed to ${isEditMode ? 'update' : 'create'} transfer`)
        }
        setSaving(false)
        return
      }

      const transfer = await res.json()

      if (isEditMode) {
        toast.success(`Transfer ${transfer.transferNo} updated!`)
        onSaved?.(transfer)
        onClose()
      } else {
        // If requesting approval (skip for now since we need items)
        if (requestApproval) {
          toast.info('Add items on the next page before requesting approval')
        }

        toast.success(`Transfer ${transfer.transferNo} created! Add items to complete.`)
        onSaved?.(transfer)
        onClose()

        // Navigate to detail page to add items
        router.push(`/c/${slug}/stock-transfers/${transfer.id}`)
      }
    } catch (err) {
      console.error('Error creating transfer:', err)
      setError('Failed to create transfer')
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({
      fromWarehouseId: null,
      toWarehouseId: null,
      notes: '',
    })
    setError('')
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={isEditMode ? `${isViewOnly ? 'View' : 'Edit'} Transfer ${editTransfer?.transferNo}` : 'New Stock Transfer'}
      size="md"
    >
      <div className="space-y-6">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm flex items-center gap-2">
            <AlertTriangle size={16} />
            {error}
          </div>
        )}

        {/* Transfer Direction Visual */}
        <div className="flex items-center justify-center gap-4 py-4 bg-pp-surface-2 rounded">
          <div className="text-center">
            <Warehouse size={32} className="mx-auto text-pp-primary mb-2" />
            <span className="text-sm text-pp-fg-soft">Source</span>
          </div>
          <ArrowRight size={24} className="text-pp-fg-muted rtl:-scale-x-100" />
          <div className="text-center">
            <Warehouse size={32} className="mx-auto text-pp-success mb-2" />
            <span className="text-sm text-pp-fg-soft">Destination</span>
          </div>
        </div>

        {/* Warehouse Selection */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-2">
              <Warehouse size={14} className="inline me-1 text-pp-primary" />
              From Warehouse {!isViewOnly && <span className="text-pp-danger">*</span>}
            </label>
            <WarehouseSelector
              value={formData.fromWarehouseId}
              onChange={(id) => setFormData(prev => ({ ...prev, fromWarehouseId: id }))}
              required
              placeholder="Select source warehouse"
              disabled={isViewOnly}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">
              <Warehouse size={14} className="inline me-1 text-pp-success" />
              To Warehouse {!isViewOnly && <span className="text-pp-danger">*</span>}
            </label>
            <WarehouseSelector
              value={formData.toWarehouseId}
              onChange={(id) => setFormData(prev => ({ ...prev, toWarehouseId: id }))}
              required
              placeholder="Select destination warehouse"
              disabled={isViewOnly}
              // Station 1.9b, OD-7: the destination of a transfer may sit in
              // another branch, so this picker asks for the names of the
              // active warehouses of the company.
              purpose="transfer-destination"
            />
          </div>
        </div>

        {/* Same warehouse warning */}
        {sameWarehouse && (
          <div className="p-3 bg-pp-warning-soft border border-pp-warning rounded text-sm text-pp-warning flex items-start gap-2">
            <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
            <span>Source and destination warehouses must be different.</span>
          </div>
        )}

        {/* Notes */}
        <div>
          <label className="block text-sm font-medium mb-2">
            Notes
          </label>
          <textarea
            value={formData.notes}
            onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
            rows={3}
            className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-pp-ring disabled:bg-pp-surface-2 disabled:cursor-not-allowed"
            placeholder="Reason for transfer, special instructions, etc..."
            disabled={isViewOnly}
          />
        </div>

        {/* Info box - only show for create mode */}
        {!isEditMode && (
          <div className="p-3 bg-pp-info-soft border border-pp-primary rounded">
            <p className="text-sm text-pp-primary">
              After creating the transfer, you will be redirected to add items and their quantities.
            </p>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
          {isViewOnly ? (
            <Button
              type="button"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-fg text-pp-primary-fg rounded hover:bg-pp-fg active:bg-pp-fg"
            >
              Close
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={handleClose}
                disabled={saving}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 disabled:opacity-50 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => handleSubmit(false)}
                disabled={saving || sameWarehouse || !formData.fromWarehouseId || !formData.toWarehouseId}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
              >
                {saving ? (
                  isEditMode ? 'Updating...' : 'Creating...'
                ) : isEditMode ? (
                  'Update'
                ) : (
                  <>
                    <ArrowRightLeft size={16} />
                    Create & Add Items
                  </>
                )}
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
