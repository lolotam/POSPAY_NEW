'use client'

import { useTranslations } from 'next-intl'
import { useState, useCallback, useMemo } from 'react'
import { useCurrency } from '@/hooks/useCurrency'
import { currencyDecimals, moneyInputStep } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { EditableGrid, ColumnDef } from '@/components/ui/editable-grid'
import { LinkFieldOption } from '@/components/ui/link-field'
import { AlertModal } from '@/components/ui/alert-modal'
import { toast } from '@/components/ui/toast'
import { formatItemLabel } from '@/lib/utils/item-display'

interface EstimateItem {
  id: string
  itemType: 'service' | 'part'
  itemId: string | null
  partName: string | null
  quantity: string | null
  unitPrice: string | null
  originalAmount: string
  approvedAmount: string | null
  status: 'pending' | 'approved' | 'price_adjusted' | 'rejected' | 'requires_reinspection'
  rejectionReason: string | null
  assessorNotes: string | null
  item?: { name: string } | null
}

// Grid row type - flattened for editing
interface PartGridRow {
  [key: string]: unknown
  id: string
  itemId: string
  itemName: string
  quantity: number
  unitPrice: number
  originalAmount: number
  approvedAmount: number | null
  status: string
  isNew?: boolean
}

interface EstimatePartsGridProps {
  estimateId: string
  items: EstimateItem[]
  canEdit: boolean
  canReview: boolean
  isCompleted: boolean
  onRefresh: () => void
  onSaved?: () => void
  searchItems: (search: string) => Promise<LinkFieldOption[]>
  onCreateItem?: (name: string) => void
  expectedUpdatedAt?: string | null
  onConflict?: () => void
  businessType?: string | null
}

function generateTempId(): string {
  return `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-success-soft text-pp-success',
  price_adjusted: 'bg-pp-info-soft text-pp-info',
  rejected: 'bg-pp-danger-soft text-pp-danger',
  requires_reinspection: 'bg-pp-warning-soft text-pp-warning border border-pp-warning',
}

export function EstimatePartsGrid({
  estimateId,
  items,
  canEdit,
  canReview,
  isCompleted,
  onRefresh,
  onSaved,
  searchItems,
  onCreateItem,
  expectedUpdatedAt,
  onConflict,
  businessType,
}: EstimatePartsGridProps) {
  const t = useTranslations('autoService')
  const [updating, setUpdating] = useState(false)
  const [localData, setLocalData] = useState<PartGridRow[]>([])
  const [alertModal, setAlertModal] = useState<{ open: boolean; title: string; message: string; variant: 'info' | 'warning' | 'error' | 'success' }>({
    open: false,
    title: '',
    message: '',
    variant: 'info',
  })

  // Filter to parts only (source of truth from server)
  const { currency } = useCurrency()
  const serverData = useMemo(() => {
    const partItems = items.filter(item => item.itemType === 'part')
    return partItems.map(item => ({
      id: item.id,
      itemId: item.itemId || '',
      itemName: item.item ? formatItemLabel(item.item as { name: string; barcode?: string; sku?: string; oemPartNumber?: string }, businessType) : (item.partName || t('estimatePartsGrid.unknown')),
      quantity: parseFloat(item.quantity || '0') || 0,
      unitPrice: parseFloat(item.unitPrice || '0') || 0,
      originalAmount: parseFloat(item.originalAmount) || 0,
      approvedAmount: item.approvedAmount ? parseFloat(item.approvedAmount) : null,
      status: item.status,
    }))
  }, [items, businessType, t])

  // Use local data if we have pending edits, otherwise use server data
  const gridData = localData.length > 0 ? localData : serverData

  // Handle local data changes (for manual save mode)
  const handleDataChange = useCallback((newData: PartGridRow[]) => {
    setLocalData(newData)
  }, [])

  // Column definitions
  const columns = useMemo((): ColumnDef<PartGridRow>[] => {
    const statusLabels: Record<string, string> = {
      pending: t('estimatePartsGrid.pending'),
      approved: t('estimatePartsGrid.approved'),
      price_adjusted: t('estimatePartsGrid.adjusted'),
      rejected: t('estimatePartsGrid.rejected'),
      requires_reinspection: t('estimatePartsGrid.reinspect'),
    }
    const cols: ColumnDef<PartGridRow>[] = [
      {
        key: 'itemName',
        label: t('estimatePartsGrid.part'),
        type: canEdit ? 'link' : 'readonly',
        width: canReview || isCompleted ? '25%' : '35%',
        editable: canEdit,
        fetchOptions: searchItems,
        onCreateNew: onCreateItem,
        createLabel: t('estimatePartsGrid.addItem'),
        placeholder: t('estimatePartsGrid.search'),
        onChange: (value, _row, _index, option) => ({
          itemId: value as string,
          itemName: option?.data?.name as string || option?.label || '',
          unitPrice: parseFloat(option?.data?.sellingPrice as string || '0'),
        }),
      },
      {
        key: 'quantity',
        label: t('estimatePartsGrid.qty'),
        type: canEdit ? 'number' : 'readonly',
        width: '8%',
        align: 'right',
        editable: canEdit,
        min: 0.01,
        step: 1,
        precision: 0,
      },
      {
        key: 'unitPrice',
        label: t('estimatePartsGrid.unitPrice'),
        type: canEdit ? 'currency' : 'readonly',
        width: '12%',
        align: 'right',
        editable: canEdit,
        min: 0,
        step: Number(moneyInputStep(currency)),
        precision: currencyDecimals(currency),
      },
      {
        key: 'originalAmount',
        label: t('estimatePartsGrid.amount'),
        type: 'readonly',
        width: '13%',
        align: 'right',
        calculate: (row) => row.quantity * row.unitPrice,
        render: (value) => {
          const num = typeof value === 'number' ? value : 0
          return <bdi>{displayMoney(num, currency)}</bdi>
        },
      },
    ]

    // Add approved column for review/completed states
    if (canReview || isCompleted) {
      cols.push({
        key: 'approvedAmount',
        label: t('estimatePartsGrid.approved'),
        type: canReview ? 'currency' : 'readonly',
        width: '13%',
        align: 'right',
        editable: canReview,
        min: 0,
        step: Number(moneyInputStep(currency)),
        precision: currencyDecimals(currency),
        render: (value, row) => {
          if (row.status === 'rejected') {
            return <span className="text-pp-danger line-through"><bdi>{displayMoney(row.originalAmount, currency)}</bdi></span>
          }
          const num = value !== null && value !== undefined ? (value as number) : row.originalAmount
          return <bdi>{displayMoney(num, currency)}</bdi>
        },
      })

      cols.push({
        key: 'status',
        label: t('estimatePartsGrid.status'),
        type: 'readonly',
        width: '12%',
        align: 'center',
        render: (value) => {
          const status = value as string
          return (
            <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[status] || 'bg-pp-surface-2 text-pp-fg'}`}>
              {statusLabels[status] || status}
            </span>
          )
        },
      })
    }

    return cols
  }, [canEdit, canReview, isCompleted, searchItems, onCreateItem, currency, t])

  // Handle batch saving of dirty rows (manual save mode)
  const handleSaveChanges = useCallback(async (
    dirtyRows: { row: PartGridRow; index: number; changes: Record<string, unknown> }[],
    deletedRows?: PartGridRow[]
  ) => {
    setUpdating(true)
    let hasErrors = false
    let latestUpdatedAt = expectedUpdatedAt

    try {
      // Process deletions first
      if (deletedRows && deletedRows.length > 0) {
        for (const row of deletedRows) {
          if (row.id.startsWith('temp-')) continue // Skip temp rows

          const res = await fetch(`/api/insurance-estimates/${estimateId}/items?itemId=${row.id}`, {
            method: 'DELETE',
          })

          if (!res.ok) {
            const data = await res.json()
            setAlertModal({ open: true, title: t('estimatePartsGrid.error'), message: data.error || t('estimatePartsGrid.deleteFailed'), variant: 'error' })
            hasErrors = true
            break
          }
          const data = await res.json()
          if (data?.estimateUpdatedAt) latestUpdatedAt = data.estimateUpdatedAt
        }
      }

      // Process updates
      if (!hasErrors) {
        for (const { row, changes } of dirtyRows) {
          // Skip temp rows (new rows handled separately)
          if (row.id.startsWith('temp-')) continue

          // Build update payload
          const body: Record<string, unknown> = { itemId: row.id }

          if ('quantity' in changes || 'unitPrice' in changes) {
            const quantity = 'quantity' in changes ? (changes.quantity as number) : row.quantity
            const unitPrice = 'unitPrice' in changes ? (changes.unitPrice as number) : row.unitPrice
            if (quantity <= 0) {
              setAlertModal({ open: true, title: t('estimatePartsGrid.validation'), message: t('estimatePartsGrid.invalidQuantity'), variant: 'error' })
              hasErrors = true
              break
            }
            body.quantity = quantity
            body.unitPrice = unitPrice
          }

          if ('approvedAmount' in changes) {
            body.approvedAmount = changes.approvedAmount as number
            body.status = (changes.approvedAmount as number) !== row.originalAmount ? 'price_adjusted' : 'approved'
          }

          if (latestUpdatedAt) body.expectedUpdatedAt = latestUpdatedAt

          const res = await fetch(`/api/insurance-estimates/${estimateId}/items`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })

          if (res.status === 409) {
            onConflict?.()
            setAlertModal({
              open: true,
              title: t('estimatePartsGrid.conflictTitle'),
              message: t('estimatePartsGrid.conflict'),
              variant: 'warning'
            })
            hasErrors = true
            break
          }

          if (!res.ok) {
            const data = await res.json()
            setAlertModal({ open: true, title: t('estimatePartsGrid.error'), message: data.error || t('estimatePartsGrid.updateFailed'), variant: 'error' })
            hasErrors = true
            break
          }
          const data = await res.json()
          if (data?.estimateUpdatedAt) latestUpdatedAt = data.estimateUpdatedAt
        }
      }

      if (!hasErrors) {
        toast.success(t('estimatePartsGrid.updated'))
        setLocalData([]) // Clear local changes
        onRefresh()
        onSaved?.()
      } else {
        // Refresh to sync UI with server state after partial save
        onRefresh()
      }
    } catch (error) {
      console.error('Error saving parts:', error)
      setAlertModal({ open: true, title: t('estimatePartsGrid.error'), message: t('estimatePartsGrid.saveFailed'), variant: 'error' })
    } finally {
      setUpdating(false)
    }
  }, [estimateId, expectedUpdatedAt, onRefresh, onSaved, onConflict, t])

  // Handle adding new row
  const handleRowAdd = useCallback((): PartGridRow => {
    return {
      id: generateTempId(),
      itemId: '',
      itemName: '',
      quantity: 1,
      unitPrice: 0,
      originalAmount: 0,
      approvedAmount: null,
      status: 'pending',
      isNew: true,
    }
  }, [])

  // Handle deleting row
  const handleRowDelete = useCallback(async (row: PartGridRow) => {
    if (row.id.startsWith('temp-')) return

    setUpdating(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/items?itemId=${row.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        onRefresh()
        onSaved?.()
      } else {
        const data = await res.json()
        setAlertModal({ open: true, title: t('estimatePartsGrid.error'), message: data.error || t('estimatePartsGrid.deleteFailed'), variant: 'error' })
      }
    } catch (error) {
      console.error('Error deleting item:', error)
      setAlertModal({ open: true, title: t('estimatePartsGrid.error'), message: t('estimatePartsGrid.deleteFailed'), variant: 'error' })
    } finally {
      setUpdating(false)
    }
  }, [estimateId, onRefresh, onSaved, t])

  return (
    <>
      <EditableGrid
        columns={columns}
        data={gridData}
        onChange={handleDataChange}
        onRowAdd={canEdit ? handleRowAdd : undefined}
        onRowDelete={canEdit ? handleRowDelete : undefined}
        manualSave={canEdit || canReview}
        onSaveChanges={handleSaveChanges}
        showRowNumbers
        showDeleteButton={canEdit}
        showAddButton={canEdit}
        addButtonLabel={t('estimatePartsGrid.add')}
        emptyMessage={t('estimatePartsGrid.empty')}
        disabled={!canEdit && !canReview}
        loading={updating}
        footerTotals={[
          { key: 'itemName', label: t('estimatePartsGrid.total') },
          { key: 'originalAmount' },
          ...(canReview || isCompleted ? [{ key: 'approvedAmount' }] : []),
        ]}
        highlightNewRows
      />

      <AlertModal
        isOpen={alertModal.open}
        onClose={() => setAlertModal({ ...alertModal, open: false })}
        title={alertModal.title}
        message={alertModal.message}
        variant={alertModal.variant}
      />
    </>
  )
}
